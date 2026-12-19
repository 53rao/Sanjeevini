"""Blur faces/text in uploaded photos and write metadata-stripped JPEGs."""

from __future__ import annotations

import io
from typing import Any

import boto3

s3 = boto3.client("s3")
rekognition = boto3.client("rekognition")


def _box_pixels(box: dict[str, float], width: int, height: int) -> tuple[int, int, int, int] | None:
    left = max(0, min(width, int(float(box.get("Left", 0)) * width)))
    top = max(0, min(height, int(float(box.get("Top", 0)) * height)))
    right = max(0, min(width, int((float(box.get("Left", 0)) + float(box.get("Width", 0))) * width)))
    bottom = max(0, min(height, int((float(box.get("Top", 0)) + float(box.get("Height", 0))) * height)))
    return (left, top, right, bottom) if right > left and bottom > top else None


def _blur_regions(source: bytes, bucket: str, key: str) -> tuple[bytes, dict[str, int]]:
    from PIL import Image, ImageFilter

    request_image = {"S3Object": {"Bucket": bucket, "Name": key}}
    faces = rekognition.detect_faces(Image=request_image, Attributes=["DEFAULT"]).get("FaceDetails", [])
    texts = rekognition.detect_text(Image=request_image).get("TextDetections", [])
    image = Image.open(io.BytesIO(source)).convert("RGB")
    image.thumbnail((1600, 1600), Image.Resampling.LANCZOS)
    counts = {"faces": len(faces), "textRegions": 0}
    boxes = [face.get("BoundingBox", {}) for face in faces]
    for item in texts:
        if item.get("Type") == "LINE" and item.get("Geometry", {}).get("BoundingBox"):
            boxes.append(item["Geometry"]["BoundingBox"])
            counts["textRegions"] += 1

    for box in boxes:
        bounds = _box_pixels(box, image.width, image.height)
        if bounds is None:
            continue
        crop = image.crop(bounds)
        radius = max(12, min(crop.size) // 5)
        image.paste(crop.filter(ImageFilter.GaussianBlur(radius=radius)), bounds)

    for quality in (86, 78, 70):
        output = io.BytesIO()
        image.save(output, format="JPEG", quality=quality, optimize=True)
        if output.tell() <= 3_500_000:
            return output.getvalue(), counts
    raise RuntimeError("Sanitized photo is still larger than the 3.5 MB model input target")


def _sanitize_object(bucket: str, source_key: str, destination_key: str, metadata: dict[str, str]) -> dict[str, int]:
    original = s3.get_object(Bucket=bucket, Key=source_key)["Body"].read()
    sanitized, counts = _blur_regions(original, bucket, source_key)
    safe_metadata = {key: value for key, value in metadata.items() if key in {"lat", "lon", "reportid"}}
    s3.put_object(
        Bucket=bucket,
        Key=destination_key,
        Body=sanitized,
        ContentType="image/jpeg",
        Metadata=safe_metadata,
        ServerSideEncryption="aws:kms",
    )
    return counts


def handler(event: dict[str, Any], _context: Any = None) -> dict[str, Any]:
    bucket = str(event["bucket"])
    report_id = str(event["reportId"])
    main_key = str(event["mainKey"])
    meta = {"lat": str(event.get("latitude") or ""), "lon": str(event.get("longitude") or ""), "reportid": report_id}
    clean_key = f"clean/{report_id}/main.jpg"
    counts = {"main": _sanitize_object(bucket, main_key, clean_key, meta)}
    closeup_clean_key = None
    if event.get("closeupKey"):
        closeup_clean_key = f"clean/{report_id}/closeup.jpg"
        counts["closeup"] = _sanitize_object(bucket, str(event["closeupKey"]), closeup_clean_key, meta)
    result = {
        "bucket": bucket,
        "reportId": report_id,
        "mainCleanKey": clean_key,
        "closeupAvailable": closeup_clean_key is not None,
        "checks": {"sanitise": {"passed": True, "blurred": counts, "exifStripped": True}},
    }
    if closeup_clean_key:
        result["closeupCleanKey"] = closeup_clean_key
    return result
