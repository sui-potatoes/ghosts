// Copyright (c) Sui Potatoes
// SPDX-License-Identifier: MIT

/**
 * The street's drinks vending machine, as one shape for everything that
 * builds it: the catalog's breakable `vending` prop (`scene/prop-assets.ts`,
 * the machines beside Black Rain's shops) and the shop kit's wall-backed
 * `shop-vending-drinks` (`shop/street.ts`, what the editor's palette places).
 * Three-free: each caller supplies its own boxes and materials, so the two
 * stay the same model without sharing a kit. Metres, floor origin, the lit
 * front on +z, the cabinet centred on the origin.
 */

/** Cabinet colours, by variant. */
export const VENDING_SHELLS = [0xc7c9c1, 0x823e37, 0x33505e] as const;
/** The product grid's colours, cycled along the rows. */
export const VENDING_PRODUCTS = [
  0xa44b3e, 0xbbab65, 0x54747b, 0xabae9e,
] as const;
/** The lit display behind the products: off by day. */
export const VENDING_DISPLAY = {
  color: 0xb4c9c3,
  emissive: 0x8fe9f2,
  glow: 1.6,
  roughness: 0.45,
} as const;
/** The light a machine spills on the pavement in front of it: short, unshadowed, off by day. */
export const VENDING_SPILL = {
  color: 0x9fe9f0,
  intensity: 20,
  distance: 5,
  at: [0, 1.15, 0.78],
} as const;
/** Half the cabinet's depth: a wall-backed machine sits this far in front of its back edge. */
export const VENDING_HALF_DEPTH = 0.32;

type Box = (
  x: number,
  y: number,
  z: number,
  w: number,
  h: number,
  d: number,
) => void;

export interface VendingParts {
  /** The cabinet. */
  shell: Box;
  /** The lit display panel. */
  display: Box;
  /** One product on the grid, in its colour. */
  product(
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    color: number,
  ): void;
  /** The DRINKS plate over the display: centre and size of the lettering. */
  label(x: number, y: number, z: number, w: number, h: number): void;
  /** The delivery tray (rubber) and the coin panel (steel). */
  tray: Box;
  coins: Box;
}

/** Lay the machine out through `parts`. */
export function buildVending(parts: VendingParts) {
  parts.shell(0, 0.91, 0, 0.84, 1.82, 0.64);
  parts.display(0, 1.2, 0.33, 0.69, 0.96, 0.025);
  parts.label(0, 1.74, 0.335, 0.7, 0.16);
  for (let row = 0; row < 3; row++)
    for (let col = 0; col < 5; col++)
      parts.product(
        -0.26 + col * 0.13,
        0.85 + row * 0.25,
        0.36,
        0.07,
        0.16,
        0.045,
        VENDING_PRODUCTS[(row + col) % 4],
      );
  parts.tray(0, 0.35, 0.34, 0.5, 0.19, 0.04);
  parts.coins(0.3, 0.6, 0.34, 0.08, 0.14, 0.025);
}
