/**
 * The Founding Player campaign (founder directions of 16 Dec 2026). HCG Payments is AUTHORITATIVE for its timing and
 * availability (GET /v1/store-orders/offers, read by offer-windows.ts): the Store keeps no campaign deadline and no
 * calculation of one. This module only names the fixed commercial terms the Store checks HCG Payments' data against:
 * the two offers, their prices, and the campaign length HCG Payments' reviewed catalogue must carry.
 *
 * Opening: recorded once by HCG Payments, after the founder's explicit authorization. The end may be extended, never
 * shortened (HCG Payments locks it; offer-windows.ts refuses an earlier end than one already seen). Nothing here opens
 * a campaign or changes a price.
 */
export const FOUNDING_OFFER_ID = "lifeos-founding-player";
export const STANDARD_OFFER_ID = "lifeos-standalone";
export const CAMPAIGN_DAYS = 30;
export const CAMPAIGN_ZONE = "Europe/Oslo";
/** Founding Player 699 NOK during the campaign; Standard Player 999 NOK after it (minor units). */
export const PRICES = { [FOUNDING_OFFER_ID]: 69900, [STANDARD_OFFER_ID]: 99900 } as const;
