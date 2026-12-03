// Who signs a payment: `{kind, address, sign(message)}`. Two kinds, one shape, so the code that builds and
// checks the payment (check.js) is the same for both. Neither is ever shown the key of the other.
import { hexText } from "./pay.js";
import { addressOf, signMessage } from "./vendor/signer.js";

/** The visitor's own wallet: it shows its own approval pop-up for each message. */
export const injectedSigner = (provider, address) => ({
  kind: "wallet",
  address: address.toLowerCase(),
  sign: (message) => provider().request({ method: "personal_sign", params: [hexText(message), address] }),
});

/**
 * The browser-held spending wallet: signs without a pop-up. It refuses anything that is not a Telegraph
 * escrow payment naming itself as the payer, so a bug elsewhere cannot make it sign something else.
 */
export function spendingSigner(privateKey) {
  const address = addressOf(privateKey);
  return {
    kind: "spending",
    address,
    async sign(message) {
      if (typeof message !== "string" || !message.startsWith(`Telegraph Escrow Payment\n\nWallet: ${address}\n`)) {
        throw new Error("the spending wallet only signs Telegraph payments from itself");
      }
      return signMessage(privateKey, message);
    },
  };
}
