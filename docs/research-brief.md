# Research brief for adding cards

This is the working method used to seed the dataset. It supplements [CONTRIBUTING.md](../CONTRIBUTING.md).

## Before you start

Read `CONTRIBUTING.md`, `schema/card.schema.json` (additionalProperties is false everywhere), the vocabulary in `data/vocab/`, and one finished card such as `data/cards/sbi/sbi-cashback.json` or `data/cards/hdfc/hdfc-infinia.json`.

## Sourcing

- Do not fill anything from memory. Take every figure from a page or PDF you actually read on the day.
- Order of preference: issuer product page, card-specific T&C PDF, issuer MITC / schedule of charges, partner page (for co-brand cards), then third-party sites marked `"kind": "third_party"`.
- Issuer pages are often script-rendered and their PDFs are sometimes scanned images. Open them in a browser and read the linked T&C, MITC and fee PDFs directly; if a document cannot be read, say so rather than relying on a summary of it.
- Where issuer documents disagree, follow the most recently dated one and say so in a note.
- Anything you could not confirm is `null` (or omitted if optional). Empty arrays for welcome benefits, lounge access or milestones mean "confirmed none"; if you simply could not check, omit the field and say so in `notes`.

## What to capture for each card

- Joining and annual fee, GST, waiver threshold
- Forex markup, interest, cash advance fee, late payment slabs, redemption fee
- Base earn rate and every accelerated rate: category, merchant or app, payment mode, portal or voucher route, each with caps (amount, unit, period, shared or not, what happens beyond), minimum transaction and conditions
- What a point is worth by each redemption route, and which route `default_value_inr` uses
- Every reward exclusion, and whether it counts for fee waiver and milestones when the issuer says
- Issuer fees on particular spends: rent, wallet loads, utilities, fuel, education via apps, online gaming, and similar
- Fuel surcharge waiver, milestones, welcome and renewal benefits, lounge access, other notable benefits
- Put `"source": <index>` on rules, exclusions, charges and benefits

## Vocabulary

Use only ids from `data/vocab/`. If a card names a merchant that has no id, add it with `node scripts/add-merchant.mjs <id> "<Name>" <category-id>` rather than standing in a whole category. Do not hand-edit the vocabulary files. New categories should be rare; propose them rather than adding them.

## Finish

Run `node scripts/validate.mjs` and fix your files until there are no errors.

## Community scrutiny

After the issuer documents, check what cardholders report in practice, and record it under `community_notes`.

- Where to look: Reddit (r/CreditCardsIndia and similar), TechnoFino community, DesiDime, CardExpert comments, and recent reviews. Search for the card name with words like "devaluation", "cashback not credited", "excluded", "MCC", "capping", "hidden charges", "lounge denied", "review".
- If a site refuses automated fetching (Reddit often does), do not try to get around it. Work from what the search results show for that thread, and lean on forums that can be read normally.
- What is worth recording: terms that catch people out (which merchants or MCCs do not get the accelerated rate in practice, how refunds and caps are really applied, delays or failures in crediting), lesser-known benefits, ways to earn more, and reported or announced devaluations.
- Prefer points made by several people or in threads from the last 12 to 18 months. Skip one-off rants and anything about a named person.
- Paraphrase in a sentence or two. Do not quote posts and do not name users. Add the thread to `sources` with `"kind": "community"` and point the note at it.
- Compare each claim with the issuer documents and set `issuer_confirmed` to true, false or null (issuer silent).
- Community reports never change the structured fields. If a thread reveals a term you missed, go back and confirm it in an issuer document before recording it as an earn rule, exclusion or charge.
