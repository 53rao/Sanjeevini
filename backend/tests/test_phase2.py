import os

os.environ.setdefault("AWS_DEFAULT_REGION", "ap-south-1")
os.environ.setdefault("UPLOADS_BUCKET", "test-uploads")
os.environ.setdefault("SIGHTINGS_TABLE", "test-sightings")

import pytest

from common.geohash import encode
from common.records import canonical_name, parse_bedrock_json, report_id_from_key
from lambdas.gate.handler import handler as gate_handler
from lambdas.identify import handler as identify_module
from lambdas.route.handler import handler as route_handler
from lambdas.sanitise.handler import _box_pixels
from lambdas.source_check import handler as source_check_module
from lambdas.presign import handler as presign_module
from lambdas.report_status import handler as report_status_module
from lambdas.verify import handler as verify_module


def test_geohash_known_origin():
    assert encode(0, 0, 5) == "s0000"


def test_s3_report_id_decodes_keys():
    assert report_id_from_key("uploads/field%2Breport/main.jpg") == "field+report"


def test_name_normalization_ignores_author_citation():
    assert canonical_name("Lantana camara L.") == "lantana camara"


def test_parse_bedrock_json_with_markdown_fence():
    assert parse_bedrock_json('```json\n{"is_plant":true}\n```') == {"is_plant": True}


def test_identify_uses_converse_fallback_when_strands_is_not_packaged(monkeypatch):
    class Body:
        def read(self):
            return b"fake-jpeg"

    class S3:
        def get_object(self, **_kwargs):
            return {"Body": Body()}

    class Bedrock:
        def converse(self, **request):
            assert request["inferenceConfig"] == {"temperature": 0.7, "maxTokens": 500}
            assert request["messages"][0]["content"][1]["image"]["format"] == "jpeg"
            return {
                "output": {"message": {"content": [{"text": '{"scientific_name":"Lantana camara","confidence":0.8,"reasoning":"Leaf form","visible_features":["serrated leaves"],"is_plant":true}'}]}},
                "usage": {"inputTokens": 12, "outputTokens": 18},
            }

    monkeypatch.setattr(identify_module, "MODEL_ID", "in.test-model-v1:0")
    monkeypatch.setattr(identify_module, "_strands", lambda *_args: (_ for _ in ()).throw(ImportError("not packaged")))
    monkeypatch.setattr(identify_module.boto3, "client", lambda service: S3() if service == "s3" else Bedrock())
    result = identify_module.handler({"bucket": "test", "imageKey": "clean/id/main.jpg", "runIndex": 2})
    assert result["scientificName"] == "Lantana camara"
    assert result["runIndex"] == 2
    assert result["sdk"] == "bedrock-converse"


def test_normalized_box_clamps_to_image_bounds():
    assert _box_pixels({"Left": 0.9, "Top": 0.8, "Width": 0.4, "Height": 0.5}, 100, 80) == (90, 64, 100, 80)


def test_gate_rejects_non_report_keys_before_aws_calls():
    with pytest.raises(ValueError, match=r"uploads/\{reportId\}/main\.jpg"):
        gate_handler({"detail": {"bucket": {"name": "uploads"}, "object": {"key": "uploads/../main.jpg"}}})


class FakeSpeciesTable:
    def scan(self, **_kwargs):
        return {"Items": [{
            "speciesId": "lantana_camara",
            "acceptedName": "Lantana camara",
            "synonyms": ["Lantana aculeata"],
            "humanConfirmed": True,
            "approvedForUse": True,
            "reviewStatus": "approved",
        }]}


def _verification_event():
    return {
        "gate": {"latitude": "12.9", "longitude": "74.85"},
        "checks": {
            "runs": [
                {"scientificName": "Lantana camara", "confidence": 0.8, "isPlant": True},
                {"scientificName": "Lantana camara L.", "confidence": 0.7, "isPlant": True},
                {"scientificName": "Lantana camara", "confidence": 0.9, "isPlant": True},
            ],
            "closeup": {"scientificName": "Lantana aculeata", "isPlant": True},
        },
    }


def test_verified_species_passes_all_auto_pin_checks(monkeypatch):
    monkeypatch.setattr(verify_module, "species_table", FakeSpeciesTable())
    result = verify_module.handler(_verification_event())
    assert result["passed"] is True
    assert result["species"] == "Lantana camara"
    assert result["checks"]["consistency"]["agreementCount"] == 3


def test_unapproved_species_never_auto_pins(monkeypatch):
    class Unapproved(FakeSpeciesTable):
        def scan(self, **_kwargs):
            return {"Items": [{
                "speciesId": "lantana_camara",
                "acceptedName": "Lantana camara",
                "synonyms": [],
                "humanConfirmed": False,
                "approvedForUse": False,
                "reviewStatus": "pending_human_confirmation",
            }]}

    monkeypatch.setattr(verify_module, "species_table", Unapproved())
    result = verify_module.handler(_verification_event())
    assert result["checks"]["listMatch"]["passed"] is True
    assert result["checks"]["listMatch"]["approved"] is False
    assert result["passed"] is False


def test_griis_invasive_corpus_match_does_not_need_second_human_approval(monkeypatch):
    class SourceBacked(FakeSpeciesTable):
        def scan(self, **_kwargs):
            return {"Items": [{
                "speciesId": "lantana_camara",
                "acceptedName": "Lantana camara",
                "synonyms": ["Lantana aculeata"],
                "humanConfirmed": False,
                "approvedForUse": False,
                "corpusStatus": "known_invasive",
            }]}

    monkeypatch.setattr(verify_module, "species_table", SourceBacked())
    result = verify_module.handler(_verification_event())
    assert result["passed"] is True
    assert result["checks"]["listMatch"]["corpusStatus"] == "known_invasive"


def test_unknown_consensus_requests_source_check_and_stays_unapproved(monkeypatch):
    class EmptySpeciesTable:
        def scan(self, **_kwargs):
            return {"Items": []}

    event = _verification_event()
    event["checks"]["runs"] = [
        {"scientificName": "Newplant coastalensis", "confidence": 0.8, "isPlant": True},
        {"scientificName": "Newplant coastalensis", "confidence": 0.7, "isPlant": True},
        {"scientificName": "Newplant coastalensis", "confidence": 0.9, "isPlant": True},
    ]
    event["checks"].pop("closeup")
    monkeypatch.setattr(verify_module, "species_table", EmptySpeciesTable())
    result = verify_module.handler(event)
    assert result["passed"] is False
    assert result["needsSourceCheck"] is True


def test_source_lookup_and_llm_assessment_are_evidence_only():
    from urllib.parse import parse_qs, urlparse

    urls = []

    class Response:
        def __init__(self, value):
            self.value = value

        def __enter__(self):
            return self

        def __exit__(self, *_args):
            return None

        def read(self):
            import json
            return json.dumps(self.value).encode()

    def fake_open(request, timeout):
        urls.append(request.full_url)
        if "/match/nameusage" in request.full_url:
            return Response({"id": "record-1", "scientificName": "Newplant coastalensis"})
        return Response({"scientificName": "Newplant coastalensis", "status": "ACCEPTED"})

    evidence = source_check_module.lookup_griis("Newplant coastalensis", opener=fake_open)
    assert len(urls) == 2
    assert parse_qs(urlparse(urls[0]).query)["q"] == ["Newplant coastalensis"]
    assert evidence["taxonRecord"]["status"] == "ACCEPTED"

    class Bedrock:
        def converse(self, **request):
            assert "infer invasiveness" in request["messages"][0]["content"][0]["text"].lower()
            return {"output": {"message": {"content": [{"text": '{"evidence_found":false,"status":"insufficient","summary":"Taxonomy match only.","source_title":"GRIIS India v1.6","source_url":"ignored"}'}]}}}

    assessment = source_check_module.assess_source("Newplant coastalensis", evidence, client=Bedrock())
    assert assessment["evidenceFound"] is False
    assert assessment["humanReviewRequired"] is True
    assert assessment["sourceUrl"] == source_check_module.GRIIS_SOURCE


def test_presign_creates_jpegs_with_upload_limits_and_location_metadata(monkeypatch):
    calls = []

    class S3:
        def generate_presigned_post(self, **kwargs):
            calls.append(kwargs)
            return {"url": "https://s3.example/upload", "fields": kwargs["Fields"]}

    monkeypatch.setattr(presign_module, "s3", S3())
    report_id = "123e4567-e89b-42d3-a456-426614174000"
    response = presign_module.handler({
        "headers": {"origin": "http://localhost:3000"},
        "body": __import__("json").dumps({
            "reportId": report_id,
            "mainSizeBytes": 1500,
            "closeupSizeBytes": 1200,
            "latitude": 12.9,
            "longitude": 74.85,
            "note": "along the field edge",
        }),
    })
    body = __import__("json").loads(response["body"])
    assert response["statusCode"] == 201
    assert body["uploads"]["main"]["key"] == f"uploads/{report_id}/main.jpg"
    assert body["uploads"]["closeup"]["key"] == f"uploads/{report_id}/closeup.jpg"
    assert calls[0]["Fields"]["x-amz-meta-lat"] == "12.9"
    assert calls[0]["Fields"]["x-amz-meta-lon"] == "74.85"
    assert ["content-length-range", 1, 8 * 1024 * 1024] in calls[0]["Conditions"]
    assert calls[0]["Fields"]["Content-Type"] == "image/jpeg"


def test_presign_rejects_oversized_photo_before_s3_call(monkeypatch):
    class S3:
        def generate_presigned_post(self, **_kwargs):
            raise AssertionError("S3 must not be called for invalid sizes")

    monkeypatch.setattr(presign_module, "s3", S3())
    response = presign_module.handler({"body": '{"reportId":"123e4567-e89b-42d3-a456-426614174000","mainSizeBytes":9000000}'})
    assert response["statusCode"] == 400


def test_report_status_returns_processing_until_pipeline_writes_status(monkeypatch):
    class Table:
        def query(self, **_kwargs):
            return {"Items": []}

    monkeypatch.setattr(report_status_module, "TABLE", Table())
    class MissingObject(Exception):
        response = {"ResponseMetadata": {"HTTPStatusCode": 404}}

    class S3:
        exceptions = type("Exceptions", (), {"ClientError": MissingObject})

        def head_object(self, **_kwargs):
            raise MissingObject()

    monkeypatch.setattr(report_status_module, "s3", S3())
    response = report_status_module.handler({"pathParameters": {"id": "123e4567-e89b-42d3-a456-426614174000"}})
    assert response["statusCode"] == 200
    assert __import__("json").loads(response["body"])["status"] == "processing"
    assert __import__("json").loads(response["body"])["mainPhotoUploaded"] is False


def test_report_status_recovers_if_main_upload_succeeded_but_client_missed_response(monkeypatch):
    class Table:
        def query(self, **_kwargs):
            return {"Items": []}

    class S3:
        exceptions = type("Exceptions", (), {"ClientError": Exception})

        def head_object(self, **kwargs):
            assert kwargs["Key"].endswith("/main.jpg")
            return {"ContentLength": 1200}

    monkeypatch.setattr(report_status_module, "TABLE", Table())
    monkeypatch.setattr(report_status_module, "s3", S3())
    response = report_status_module.handler({"pathParameters": {"id": "123e4567-e89b-42d3-a456-426614174000"}})
    assert __import__("json").loads(response["body"])["mainPhotoUploaded"] is True


def test_gate_note_metadata_decodes_back_to_utf8():
    from lambdas.gate.handler import _decode_note
    import base64

    encoded = base64.urlsafe_b64encode("Cerca de la costa 🌿".encode()).decode()
    assert _decode_note(encoded) == "Cerca de la costa 🌿"


def test_route_sends_nonpassing_result_to_review():
    assert route_handler({"gate": {"gatePassed": True}, "checks": {"verification": {"passed": False}}})["decision"] == "pending"
    assert route_handler({"gate": {"gatePassed": False}})["decision"] == "retake"
