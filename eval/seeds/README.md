# Seed test data

Everything in this folder was written for testing Pocket. None of it is a real record.

- `statement.csv` is a made-up year of card and bank transactions with 15 planted subscriptions. `truth.json` lists what Pocket should find in it.
- `sentences-30.jsonl` holds 30 invented trip sentences with the expected payer, amount, currency and split.
- `documents-8.json` holds 8 invented letters and text messages, some written to look like common scams. Account numbers, phone numbers and amounts are made up. Where a document names a real agency or company, it is there because scams imitate them; the document itself was never sent by that organization.
- `*_receipt_photo.txt` are the OCR readings of three generated receipt images. The images are not in the repo.
