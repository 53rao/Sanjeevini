from scripts.seed_species import DEFAULT_SEED, load_species, seed_items


def test_seed_records_have_unique_ids_and_expected_regional_sources() -> None:
    records = load_species(DEFAULT_SEED)

    species_ids = [record["speciesId"] for record in records]
    assert len(species_ids) == len(set(species_ids))
    assert len(records) == 39
    assert {evidence["region"] for record in records for evidence in record["regionalEvidence"]} == {
        "Kerala",
        "Karnataka",
    }


def test_corpus_includes_review_candidates_without_auto_approving_them() -> None:
    records = load_species(DEFAULT_SEED)
    pending = [record for record in records if not record["approvedForUse"]]

    assert len(pending) == 39
    assert [record["acceptedName"] for record in pending if record["reviewStatus"] == "needs_local_expert_review"] == [
        "Achyranthes aspera"
    ]
    assert len(seed_items(records)) == 39
    assert sum(record["corpusStatus"] == "known_invasive" for record in records) == 34
    assert sum(record["corpusStatus"] == "needs_review" for record in records) == 5


def test_confirmed_species_are_the_only_records_approved_for_seed() -> None:
    records = load_species(DEFAULT_SEED)

    assert all(not record["humanConfirmed"] for record in records)
    assert all(not record["approvedForUse"] for record in records)


def test_seed_data_contains_source_attribution() -> None:
    records = load_species(DEFAULT_SEED)

    assert all(record["source"] and record["regionalEvidence"] for record in records)
    assert any(record["griis"] and record["griis"]["invasiveStatus"] == "Invasive" for record in records)


def test_upsert_preserves_existing_human_decision():
    from scripts.seed_species import upsert_species

    class Table:
        kwargs = None

        def update_item(self, **kwargs):
            self.kwargs = kwargs

    table = Table()
    record = {"speciesId": "lantana_camara", "corpusStatus": "known_invasive", "humanConfirmed": False, "approvedForUse": False, "reviewStatus": "pending"}
    upsert_species(table, record)
    expression = table.kwargs["UpdateExpression"]
    assert "if_not_exists(#f2, :v2)" in expression
    assert "if_not_exists(#f3, :v3)" in expression
