// Copyright (c) Sui Potatoes
// SPDX-License-Identifier: MIT

/**
 * Credits as plain text: the mark and the amount for strings that cannot hold
 * the drawn mark (`<Credits>` in `Credits.tsx`): the command bar's titles and
 * hints, aria labels, issue messages. The mark is U+00A4 CURRENCY SIGN, the
 * generic sign no country uses; IBM Plex Mono and Inter both carry it in the
 * latin subsets the app ships, so it never falls back to another font.
 */

/** `¤`: credits in plain text. */
export const CREDIT_MARK = "¤";

/** `¤55`. */
export const creditsText = (n: number): string => `${CREDIT_MARK}${n}`;

/** `+¤15`, `−¤10`, `+¤0`. */
export const creditsDelta = (n: number): string =>
    n > 0 ? `+${creditsText(n)}` : n < 0 ? `−${creditsText(-n)}` : `+${creditsText(0)}`;

/** What a screen reader says: `55 credits`, `1 credit`. */
export const creditsLabel = (n: number): string =>
    `${n} ${Math.abs(n) === 1 ? "credit" : "credits"}`;
