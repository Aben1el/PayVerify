# Real SMS samples (private data removed where possible)

## Telebirr – SENDER side (debit). Must be IGNORED by the verifier.
Dear Abenezer
You have transferred ETB 50.00 to ABDULFETAH JEMAL (2519****9297) on 17/12/2026 20:14:09. Your transaction number is DLH8PHHON2. The service fee is ETB 0.87 and 15% VAT on the service fee is ETB 0.13. Your current E-Money Account balance is ETB 49.25. To download your payment information please click this link: https://transactioninfo.ethiotelecom.et/receipt/DLH8PHHON2.
Thank you for using telebirr
Ethio telecom

Facts: txn number = 10 chars A-Z0-9 after "Your transaction number is". Date format dd/mm/yyyy hh:mm:ss.
The RECEIVER gets a similar message ("You have received ETB ... from ...") with the SAME transaction number.
STILL NEEDED: a real receiver-side sample + its sender ID (shown on the phone, probably 127) to confirm the parser.
