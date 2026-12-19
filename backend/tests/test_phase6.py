import json
import os
import sys
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from pathlib import Path

os.environ.setdefault("AWS_DEFAULT_REGION", "ap-south-1")
os.environ.setdefault("SPECIES_TABLE", "test-species")
os.environ.setdefault("SIGHTINGS_TABLE", "test-sightings")
os.environ.setdefault("REVIEWS_TABLE", "test-reviews")
os.environ.setdefault("REVIEW_QUEUE_URL", "https://sqs.ap-south-1.amazonaws.com/123456789012/test-review")
os.environ.setdefault("REVIEW_TOPIC_ARN", "arn:aws:sns:ap-south-1:123456789012:test-review")
os.environ.setdefault("REPORTER_ORIGIN", "https://field.example.org")

ROOT = Path(__file__).resolve().parents[2]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from common.costs import estimate_bedrock_cost_usd, usage_from_runs
from lambdas.scheduler import handler as scheduler_module
from lambdas.verify import handler as verify_module
from lambdas.write_pending import handler as write_pending_module


def test_bedrock_cost_estimate_and_run_totals():
    assert estimate_bedrock_cost_usd({"inputTokens": 1000, "outputTokens": 1000}, 0.0011, 0.0055) == 0.0066
    assert estimate_bedrock_cost_usd({"input_tokens": 500, "output_tokens": 200}, 0.0011, 0.0055) == 0.00165
    totals, cost = usage_from_runs(
        [{"usage": {"inputTokens": 1000, "outputTokens": 1000}}],
        {"usage": {"inputTokens": 1000, "outputTokens": 0}},
    )
    assert totals == {"inputTokens": 2000, "outputTokens": 1000}
    assert cost == 0.0077


def test_verify_emits_estimated_cost_per_photo_metric(monkeypatch):
    class FakeSpeciesTable:
        def scan(self, **_kwargs):
            return {"Items": [{
                "speciesId": "lantana_camara",
                "acceptedName": "Lantana camara",
                "synonyms": [],
                "humanConfirmed": False,
                "approvedForUse": False,
                "corpusStatus": "known_invasive",
            }]}

    published = []
    monkeypatch.setattr(verify_module, "species_table", FakeSpeciesTable())
    monkeypatch.setattr(verify_module, "_emit_cost_metric", lambda cost, report_id=None: published.append((cost, report_id)))
    event = {
        "gate": {"reportId": "rep-cost", "latitude": "12.9", "longitude": "74.85"},
        "checks": {
            "runs": [
                {"scientificName": "Lantana camara", "confidence": 0.8, "isPlant": True, "usage": {"inputTokens": 1000, "outputTokens": 1000}},
                {"scientificName": "Lantana camara", "confidence": 0.7, "isPlant": True, "usage": {"inputTokens": 1000, "outputTokens": 1000}},
                {"scientificName": "Lantana camara", "confidence": 0.9, "isPlant": True, "usage": {"inputTokens": 1000, "outputTokens": 1000}},
            ],
        },
    }
    result = verify_module.handler(event)
    assert result["passed"] is True
    assert result["estimatedCostUsd"] == 0.0198
    assert result["usage"] == {"inputTokens": 3000, "outputTokens": 3000}
    assert published == [(0.0198, "rep-cost")]


def test_scheduler_gbif_refresh_upserts_licensed_records(monkeypatch):
    upserts = []

    class FakeTable:
        def scan(self, **_kwargs):
            return {"Items": [{"acceptedName": "Lantana camara", "corpusStatus": "known_invasive"}]}

        def batch_writer(self, **_kwargs):
            class Batch:
                def __enter__(self_inner):
                    return self_inner

                def __exit__(self_inner, *_args):
                    return False

                def put_item(self_inner, **kwargs):
                    upserts.append(kwargs["Item"])

            return Batch()

    monkeypatch.setattr(scheduler_module, "species_table", FakeTable())
    monkeypatch.setattr(scheduler_module, "sightings_table", FakeTable())
    monkeypatch.setattr("common.map_seed.fetch_gbif", lambda species, limit: [{
        "geohash5": "tde6n",
        "ts#id": "2026-12-18T00:00:00+00:00#seed:gbif:1",
        "sightingId": "seed:gbif:1",
        "species": "Lantana camara",
        "status": "seed",
        "lat": 12.87,
        "lon": 74.85,
        "createdAt": "2026-12-18T00:00:00+00:00",
        "source": "GBIF",
        "sourceUrl": "https://www.gbif.org/occurrence/1",
        "license": "CC BY 4.0",
    }])
    result = scheduler_module.gbif_refresh({"limitPerSpecies": 15})
    assert result["recordsUpserted"] == 1
    assert isinstance(upserts[0]["lat"], Decimal)
    assert isinstance(upserts[0]["lon"], Decimal)
    assert upserts[0]["license"] == "CC BY 4.0"


def test_scheduler_stale_reminder_publishes_old_pending_only(monkeypatch):
    old = (datetime.now(timezone.utc) - timedelta(hours=30)).isoformat().replace("+00:00", "Z")
    fresh = (datetime.now(timezone.utc) - timedelta(hours=2)).isoformat().replace("+00:00", "Z")

    class FakeTable:
        def query(self, **_kwargs):
            return {
                "Items": [
                    {"sightingId": "old-report", "species": "Lantana camara", "status": "pending", "createdAt": old},
                    {"sightingId": "fresh-report", "species": "Mikania micrantha", "status": "pending", "createdAt": fresh},
                ]
            }

    published = []

    class FakeSns:
        def publish(self, **kwargs):
            published.append(kwargs)

    monkeypatch.setattr(scheduler_module, "sightings_table", FakeTable())
    monkeypatch.setattr(scheduler_module, "sns", FakeSns())
    result = scheduler_module.stale_reminder({"hours": 24})
    assert result["overdue"] == 1
    assert result["published"] is True
    assert result["reportIds"] == ["old-report"]
    assert "https://field.example.org/review?id=old-report" in published[0]["Message"]
    assert "fresh-report" not in published[0]["Message"]


def test_scheduler_stale_reminder_is_quiet_when_nothing_is_old(monkeypatch):
    class FakeTable:
        def query(self, **_kwargs):
            return {"Items": []}

    class FailSns:
        def publish(self, **_kwargs):
            raise AssertionError("Should not publish when no report is overdue")

    monkeypatch.setattr(scheduler_module, "sightings_table", FakeTable())
    monkeypatch.setattr(scheduler_module, "sns", FailSns())
    result = scheduler_module.stale_reminder({"hours": 24})
    assert result["overdue"] == 0
    assert result["published"] is False


def test_bedrock_timeout_failure_routes_report_to_review(monkeypatch):
    saved = []
    queued = []
    published = []

    class FakeTable:
        def put_item(self, **kwargs):
            saved.append(kwargs["Item"])

    class FakeSqs:
        def send_message(self, **kwargs):
            queued.append(kwargs)

    class FakeSns:
        def publish(self, **kwargs):
            published.append(kwargs)

    monkeypatch.setattr(write_pending_module, "table", FakeTable())
    monkeypatch.setattr(write_pending_module, "sqs", FakeSqs())
    monkeypatch.setattr(write_pending_module, "sns", FakeSns())
    result = write_pending_module.handler({
        "gate": {
            "reportId": "22222222-2222-4222-8222-222222222222",
            "bucket": "test-uploads",
            "mainKey": "uploads/22222222-2222-4222-8222-222222222222/main.jpg",
            "latitude": "12.9141",
            "longitude": "74.8560",
            "createdAt": "2026-12-19T02:00:00Z",
        },
        "sanitise": {"mainCleanKey": "clean/22222222-2222-4222-8222-222222222222/main.jpg"},
        "checks": {"error": {"Error": "BedrockTimeout", "Cause": "Read timeout from Bedrock"}},
    })
    assert result["status"] == "pending"
    assert saved[0]["status"] == "pending"
    assert saved[0]["checks"]["error"] == {"Error": "BedrockTimeout", "Cause": "Read timeout from Bedrock"}
    assert len(queued) == 1
    assert len(published) == 1
    assert "review?id=22222222-2222-4222-8222-222222222222" in published[0]["Message"]


def test_timeout_demo_script_routes_to_review():
    from scripts import demo_timeout_route

    result = demo_timeout_route.run_demo()
    assert result["persistedStatus"] == "pending"
    assert result["persistedError"]["Error"] == "BedrockTimeout"
    assert result["reviewQueueMessages"] == 1
    assert result["snsAlerts"] == 1


def test_eval_runner_dry_run_and_metrics(tmp_path):
    sys.path.insert(0, str(ROOT))
    import importlib.util

    spec = importlib.util.spec_from_file_location("run_eval_phase6", ROOT / "eval" / "run_eval.py")
    module = importlib.util.module_from_spec(spec)
    assert spec and spec.loader
    spec.loader.exec_module(module)

    labels = tmp_path / "labels.csv"
    labels.write_text(
        "photo,true_species,is_invasive\n"
        "a.jpg,Lantana camara,true\n"
        "b.jpg,Native shrub,false\n"
        "c.jpg,Chromolaena odorata,true\n",
        encoding="utf-8",
    )
    for name in ("a.jpg", "b.jpg", "c.jpg"):
        (tmp_path / name).write_bytes(b"fake")
    rows = module.load_labels(labels)
    assert len(rows) == 3
    assert rows[0]["is_invasive"] is True
    assert rows[1]["is_invasive"] is False
    assert module.main(["--labels", str(labels), "--dry-run"]) == 0

    results = [
        {**rows[0], "status": "auto", "species": "Lantana camara", "inputTokens": 1000, "outputTokens": 1000, "costUsd": 0.0066, "usageMeasured": True},
        {**rows[1], "status": "pending", "species": "Lantana camara", "inputTokens": 1000, "outputTokens": 1000, "costUsd": 0.0066, "usageMeasured": True},
        {**rows[2], "status": "auto", "species": "Mikania micrantha", "inputTokens": 1000, "outputTokens": 1000, "costUsd": 0.0066, "usageMeasured": True},
    ]
    summary = module.summarize(results)
    assert summary["total"] == 3
    assert summary["correct"] == 2
    assert summary["autoPinned"] == 2
    assert summary["wrongAutoPins"] == 1
    assert summary["wrongAutoPinRate"] == 50.0
    assert summary["sentToReview"] == 1
    assert summary["costPer1000Usd"] == 6.6
    rendered = module.render_results(results, input_price_per_1k=0.0011, output_price_per_1k=0.0055)
    assert "66.67% correct on 3 photos, 33.33% sent to review." in rendered
    assert "Wrong auto-pin rate" in rendered
    assert "$6.6000" in rendered
