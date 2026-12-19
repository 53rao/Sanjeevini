# Species source data

`griis-india-v1.6.zip` is the India checklist downloaded from the [GBIF-hosted GRIIS resource](https://cloud.gbif.org/griis/resource?r=griis-india&v=1.6), version 1.6 published 26 March 2026. The dataset is licensed **CC BY 4.0**. Cite it as: Sankaran K V, Khuroo A A, Raghavan R, Molur S, Kumar B, Wong L J, Pagad S (2026), *Global Register of Introduced and Invasive Species - India*, version 1.6, Invasive Species Specialist Group ISSG.

The regional evidence file is based on:

- Sankaran K. V., Sajeev T. V., and Suresh T. A. (2014), “Invasive Plant Threats to Forests in the Humid Tropics: A Case Study from Kerala State, India.” The paper reports a 2012–2013 survey across 655 observations and 38 invasive alien plants. [Source PDF](https://v1.wii.gov.in/images/images/documents/RTI/2021-22_Qtr-IV_RTI_91_Reply_TarikaJain_0007.pdf)
- Forest Survey of India, *India State of Forest Report 2023*, Karnataka Table 10.12.18, “Major Invasive Species in the State Inside the RFA/Green Wash.” The extent estimates are statewide and are not district-specific. [Source PDF](https://fsi.nic.in/uploads/isfr2023/isfr_book_eng-vol-2_2023.pdf#page=176)

`../regional_species_evidence.csv` is the traceable extraction of names and evidence from those sources. `../species_seed.json` is generated locally by `scripts/build_species_seed.py`, joining those regional records to GRIIS taxonomic names and invasive status when a match exists. The regional evidence is historical/state-level; it does not claim every taxon is present in Mangaluru city or Dakshina Kannada. `../species_confirmed.json` starts empty. The human must add accepted names there before the generator marks them approved for database seeding. `Achyranthes aspera` remains held for local expert review even if listed there, because FSI lists it as invasive in Karnataka but GRIIS does not list it as an invasive alien species.
