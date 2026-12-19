import json
import os
from decimal import Decimal

os.environ.setdefault("AWS_DEFAULT_REGION", "ap-south-1")
os.environ.setdefault("SIGHTINGS_TABLE", "test-sightings")
os.environ.setdefault("REVIEWS_TABLE", "test-reviews")
os.environ.setdefault("UPLOADS_BUCKET", "test-uploads")
os.environ.setdefault("REVIEW_QUEUE_URL", "https://sqs.ap-south-1.amazonaws.com/123456789012/test-review")
os.environ.setdefault("REVIEW_TOPIC_ARN", "arn:aws:sns:ap-south-1:123456789012:test-review")
os.environ.setdefault("REPORTER_ORIGIN", "https://field.example.org")

from lambdas.review import handler as review_module
from lambdas.write_pending import handler as write_pending_module


def test_review_pending_lists_items_from_by_status_gsi(monkeypatch):
    class FakeSightings:
        def query(self, **kwargs):
            assert kwargs["IndexName"] == "byStatus"
            return {
                "Items": [
                    {
                        "sightingId": "rep-1",
                        "species": "Lantana camara",
                        "status": "pending",
                        "createdAt": "2026-12-19T02:00:00Z",
                        "lat": Decimal("12.91"),
                        "lon": Decimal("74.85"),
                        "photoKey": "clean/rep-1/main.jpg",
                    }
                ]
            }

    monkeypatch.setattr(review_module, "sightings_table", FakeSightings())
    response = review_module.handler({"httpMethod": "GET", "pathParameters": None})
    assert response["statusCode"] == 200
    body = json.loads(response["body"])
    assert body["count"] == 1
    assert body["items"][0]["sightingId"] == "rep-1"
    assert body["items"][0]["hasCleanPhoto"] is True


def test_review_detail_presigns_only_clean_photos(monkeypatch):
    class FakeSightings:
        def query(self, **_kwargs):
            return {
                "Items": [
                    {
                        "sightingId": "rep-2",
                        "species": "Mikania micrantha",
                        "status": "pending",
                        "photoKey": "uploads/rep-2/main.jpg",  # Must NOT be presigned!
                        "checks": {"runs": [{"scientificName": "Mikania micrantha", "confidence": 0.6}]},
                    }
                ]
            }

    def fail_presign(*_args, **_kwargs):
        raise AssertionError("Should never presign an uncleaned uploads/ key")

    monkeypatch.setattr(review_module, "sightings_table", FakeSightings())
    monkeypatch.setattr(review_module.s3, "generate_presigned_url", fail_presign)
    response = review_module.handler({"httpMethod": "GET", "pathParameters": {"id": "rep-2"}})
    assert response["statusCode"] == 200
    body = json.loads(response["body"])
    assert "photoUrl" not in body
    assert body["hasCleanPhoto"] is False


def test_review_post_validates_and_updates_tables(monkeypatch):
    written_reviews = []
    updates = []

    class FakeSightings:
        def query(self, **_kwargs):
            return {
                "Items": [
                    {
                        "geohash5": "tde6j",
                        "ts#id": "2026-12-19T02:00:00Z#rep-3",
                        "sightingId": "rep-3",
                        "species": "Unknown shrub",
                        "status": "pending",
                    }
                ]
            }

        def update_item(self, **kwargs):
            updates.append(kwargs)

    class FakeReviews:
        def put_item(self, **kwargs):
            written_reviews.append(kwargs["Item"])

    monkeypatch.setattr(review_module, "sightings_table", FakeSightings())
    monkeypatch.setattr(review_module, "reviews_table", FakeReviews())

    bad = review_module.handler({
        "httpMethod": "POST",
        "pathParameters": {"id": "rep-3"},
        "body": json.dumps({"decision": "correct"}),
    })
    assert bad["statusCode"] == 400

    ok = review_module.handler({
        "httpMethod": "POST",
        "pathParameters": {"id": "rep-3"},
        "requestContext": {"authorizer": {"claims": {"email": "botanist@example.org"}}},
        "body": json.dumps({"decision": "correct", "correctedSpecies": "Lantana camara"}),
    })
    assert ok["statusCode"] == 200
    body = json.loads(ok["body"])
    assert body["status"] == "reviewed"
    assert body["species"] == "Lantana camara"
    assert body["reviewer"] == "botanist@example.org"
    assert written_reviews[0]["correctedSpecies"] == "Lantana camara"
    assert updates[0]["Key"] == {"geohash5": "tde6j", "ts#id": "2026-12-19T02:00:00Z#rep-3"}
    assert updates[0]["ExpressionAttributeValues"][":status"] == "reviewed"


def test_write_pending_includes_review_url_and_decimal_coords(monkeypatch):
    saved_items = []
    published = []

    class FakeTable:
        def put_item(self, **kwargs):
            saved_items.append(kwargs["Item"])

    class FakeSqs:
        def send_message(self, **_kwargs):
            return {}

    class FakeSns:
        def publish(self, **kwargs):
            published.append(kwargs)

    monkeypatch.setattr(write_pending_module, "table", FakeTable())
    monkeypatch.setattr(write_pending_module, "sqs", FakeSqs())
    monkeypatch.setattr(write_pending_module, "sns", FakeSns())

    result = write_pending_module.handler({
        "gate": {
            "reportId": "abc-123",
            "bucket": "uploads-b",
            "mainKey": "uploads/abc-123/main.jpg",
            "latitude": "12.9141",
            "longitude": "74.8560",
            "createdAt": "2026-12-19T02:00:00Z",
        },
        "sanitise": {"mainCleanKey": "clean/abc-123/main.jpg"},
        "checks": {"verification": {"species": "Lantana camara"}},
    })
    assert isinstance(saved_items[0]["lat"], Decimal)
    assert isinstance(saved_items[0]["lon"], Decimal)
    assert result["reviewUrl"] == "https://field.example.org/review?id=abc-123"
    assert "https://field.example.org/review?id=abc-123" in published[0]["Message"]

