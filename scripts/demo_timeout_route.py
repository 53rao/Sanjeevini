"""Local failure-case demo: Bedrock timeout routes a report to human review.

This makes no AWS or network calls. It simulates the Step Functions catch path
after the identify retries are exhausted, then calls write_pending with stubbed
DynamoDB/SQS/SNS clients so the README failure case is reproducible locally.
"""

from __future__ import annotations

import json
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT / "backend") not in sys.path:
    sys.path.insert(0, str(ROOT / "backend"))

os.environ.setdefault("AWS_DEFAULT_REGION", "ap-south-1")
os.environ.setdefault("SIGHTINGS_TABLE", "local-demo-sightings")
os.environ.setdefault("REVIEW_QUEUE_URL", "https://sqs.local/demo-review")
os.environ.setdefault("REVIEW_TOPIC_ARN", "arn:aws:sns:local:000000000000:demo-review")
os.environ.setdefault("REPORTER_ORIGIN", "https://field.example.org")


def run_demo() -> dict:
    from lambdas.identify import handler as identify_module
    from lambdas.write_pending import handler as write_pending_module

    class Body:
        def read(self) -> bytes:
            return b"fake-jpeg"

    class S3:
        def get_object(self, **_kwargs):
            return {"Body": Body()}

    def timeout(*_args, **_kwargs):
        raise TimeoutError("Simulated Bedrock ReadTimeoutError after Step Functions retries")

    class FakeBoto:
        @staticmethod
        def client(service):
            return S3() if service == "s3" else timeout

    original_boto = identify_module.boto3
    original_strands = identify_module._strands
    original_converse = identify_module._converse
    original_model = identify_module.MODEL_ID
    identify_module.boto3 = FakeBoto  # type: ignore[assignment]
    identify_module._strands = timeout  # type: ignore[assignment]
    identify_module._converse = timeout  # type: ignore[assignment]
    identify_module.MODEL_ID = identify_module.MODEL_ID or "local-timeout-demo"
    try:
        identify_module.handler({"bucket": "demo-uploads", "imageKey": "clean/demo-report/main.jpg", "runIndex": 0})
        caught = None
    except TimeoutError as error:
        caught = {"Error": "BedrockTimeout", "Cause": str(error)}
    finally:
        identify_module.boto3 = original_boto
        identify_module._strands = original_strands
        identify_module._converse = original_converse
        identify_module.MODEL_ID = original_model

    saved_items: list[dict] = []
    queue_messages: list[dict] = []
    sns_messages: list[dict] = []

    class FakeTable:
        def put_item(self, **kwargs):
            saved_items.append(kwargs["Item"])

    class FakeSqs:
        def send_message(self, **kwargs):
            queue_messages.append(kwargs)

    class FakeSns:
        def publish(self, **kwargs):
            sns_messages.append(kwargs)

    original_table = write_pending_module.table
    original_sqs = write_pending_module.sqs
    original_sns = write_pending_module.sns
    write_pending_module.table = FakeTable()  # type: ignore[assignment]
    write_pending_module.sqs = FakeSqs()  # type: ignore[assignment]
    write_pending_module.sns = FakeSns()  # type: ignore[assignment]
    event = {
        "gate": {
            "reportId": "11111111-1111-4111-8111-111111111111",
            "bucket": "demo-uploads",
            "mainKey": "uploads/11111111-1111-4111-8111-111111111111/main.jpg",
            "latitude": "12.9141",
            "longitude": "74.8560",
            "createdAt": "2026-12-19T02:00:00Z",
        },
        "sanitise": {"mainCleanKey": "clean/11111111-1111-4111-8111-111111111111/main.jpg"},
        "checks": {"error": caught},
    }
    try:
        result = write_pending_module.handler(event)
    finally:
        write_pending_module.table = original_table
        write_pending_module.sqs = original_sqs
        write_pending_module.sns = original_sns
    return {
        "bedrockError": caught,
        "persistedStatus": saved_items[0]["status"],
        "persistedError": saved_items[0]["checks"]["error"],
        "reviewQueueMessages": len(queue_messages),
        "snsAlerts": len(sns_messages),
        "reviewUrl": result["reviewUrl"],
    }


if __name__ == "__main__":
    print(json.dumps(run_demo(), indent=2))
