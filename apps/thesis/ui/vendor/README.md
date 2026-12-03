# vendor/

`signer.js` is a browser bundle of [`signer-source.js`](signer-source.js), built with
`bun build signer-source.js --outfile signer.js --target browser --format esm --minify`
against `@noble/curves` 1.9.1 and `@noble/hashes` 1.8.0 (both MIT, by Paul Miller). It makes a private key
in the browser, derives its address and signs `personal_sign` (EIP-191) messages, which a spending wallet needs
and a browser cannot do natively.

It was checked against viem on 25 random keys (same address, same signature, recovers to the same address) and
against a published test vector. `test/signer.test.mjs` keeps the vector and a sign-and-recover round trip.
