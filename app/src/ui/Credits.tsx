// Copyright (c) Sui Potatoes
// SPDX-License-Identifier: MIT

import { creditsLabel } from "./credits-model";
import "./credits.css";

/**
 * The credits mark: a hexagonal chit with a slot through it, drawn in the
 * text's own colour on the pictogram grid's terms (stroke only, square caps,
 * mitred joins), sized to the line so it reads at 10 to 13px. For text that
 * cannot hold it, `CREDIT_MARK` in `credits-model.ts`.
 */
export function CreditMark() {
    return (
        <svg
            className="gui-credit-mark"
            viewBox="0 0 12 12"
            fill="none"
            stroke="currentColor"
            strokeWidth={1.3}
            strokeLinecap="square"
            strokeLinejoin="miter"
            aria-hidden
        >
            <path d="M6 1l4.5 2.5v5L6 11 1.5 8.5v-5zM6 4v4" />
        </svg>
    );
}

type CreditsProps = {
    /** The amount; a delta is signed (`+`, `−`) when `signed` is set. */
    amount: number;
    signed?: boolean;
};

/**
 * An amount of credits: the mark, then the figure. Screen readers hear
 * `55 credits`. Ranked credits only: SUI and gas are real tokens and never
 * wear this mark.
 */
export function Credits({ amount, signed = false }: CreditsProps) {
    const sign = signed ? (amount > 0 ? "+" : amount < 0 ? "−" : "+") : amount < 0 ? "−" : "";
    return (
        <span className="gui-credits">
            <span aria-hidden>{sign}</span>
            <CreditMark />
            <span aria-hidden>{Math.abs(amount)}</span>
            <span className="sr-only">
                {signed && amount !== 0 ? sign : ""}
                {creditsLabel(Math.abs(amount))}
            </span>
        </span>
    );
}
