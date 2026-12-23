// Grand Exchange tax: 2% of the sell price since 29 May 2025, rounded down,
// capped at 5M gp per item. Prices under 50 gp round down to no tax.
// https://oldschool.runescape.wiki/w/Grand_Exchange#Exempt_from_tax

export const TAX_PERCENT = 2;
export const TAX_CAP = 5_000_000;
export const TAX_CAP_PRICE = (TAX_CAP * 100) / TAX_PERCENT; // 250M gp

export const BOND_ID = 13190;

// Matched by ID, not name, so that similar items are never exempted by accident.
export const EXEMPT_ITEMS = new Map([
  [BOND_ID, 'Old school bond'],
  // Energy potions
  [3008, 'Energy potion(4)'],
  [3010, 'Energy potion(3)'],
  [3012, 'Energy potion(2)'],
  [3014, 'Energy potion(1)'],
  // Low-level combat consumables
  [882, 'Bronze arrow'],
  [806, 'Bronze dart'],
  [884, 'Iron arrow'],
  [807, 'Iron dart'],
  [558, 'Mind rune'],
  [886, 'Steel arrow'],
  [808, 'Steel dart'],
  // Low-level food
  [365, 'Bass'],
  [2309, 'Bread'],
  [1891, 'Cake'],
  [2140, 'Cooked chicken'],
  [2142, 'Cooked meat'],
  [347, 'Herring'],
  [379, 'Lobster'],
  [355, 'Mackerel'],
  [2327, 'Meat pie'],
  [351, 'Pike'],
  [329, 'Salmon'],
  [315, 'Shrimps'],
  [361, 'Tuna'],
  // Teleports
  [8011, 'Ardougne teleport (tablet)'],
  [8010, 'Camelot teleport (tablet)'],
  [28824, 'Civitas illa fortis teleport'],
  [8009, 'Falador teleport (tablet)'],
  [3853, 'Games necklace(8)'],
  [28790, 'Kourend castle teleport (tablet)'],
  [8008, 'Lumbridge teleport (tablet)'],
  [2552, 'Ring of dueling(8)'],
  [8013, 'Teleport to house (tablet)'],
  [8007, 'Varrock teleport (tablet)'],
  // Tools
  [1755, 'Chisel'],
  [5325, 'Gardening trowel'],
  [1785, 'Glassblowing pipe'],
  [2347, 'Hammer'],
  [1733, 'Needle'],
  [233, 'Pestle and mortar'],
  [5341, 'Rake'],
  [8794, 'Saw'],
  [5329, 'Secateurs'],
  [5343, 'Seed dibber'],
  [1735, 'Shears'],
  [952, 'Spade'],
  [5331, 'Watering can'],
]);

export const isExempt = (itemId) => EXEMPT_ITEMS.has(itemId);

/** Tax in gp for selling one item. */
export function geTax(sellPrice, itemId) {
  if (isExempt(itemId)) return 0;
  // Multiply before dividing so the division is the only inexact step.
  return Math.min(Math.floor((sellPrice * TAX_PERCENT) / 100), TAX_CAP);
}

/** 'exempt', 'capped' or null, for display. */
export function taxStatus(sellPrice, itemId) {
  if (isExempt(itemId)) return 'exempt';
  return sellPrice >= TAX_CAP_PRICE ? 'capped' : null;
}
