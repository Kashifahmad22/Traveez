import {
  SUPPLIER_FAMILIES,
  SUPPLIER_FAMILY_BASE,
  SUPPLIER_FAMILY_CATEGORIES,
  SUPPLIER_FAMILY_MODULE,
  type Module,
  type SupplierCategory,
  type SupplierFamily,
} from "@ghar/contracts";

/**
 * The three supplier lists share one feature. Each screen is built for one family: its nav path, title,
 * permission module, API base and the categories it may hold (SUPPLIER_FAMILY_* from the contract).
 */
export interface FamilyConfig {
  readonly family: SupplierFamily;
  /** Nav item path; the screens mount under it. */
  readonly navPath: string;
  readonly title: string;
  readonly module: Module;
  readonly base: string;
  readonly categories: readonly SupplierCategory[];
}

const NAV_PATHS: Record<SupplierFamily, string> = {
  hotel: "/catalog/hotels",
  transport: "/catalog/transport",
  other: "/catalog/suppliers",
};

const TITLES: Record<SupplierFamily, string> = {
  hotel: "Hotel suppliers",
  transport: "Transport vendors",
  other: "Other suppliers",
};

function configFor(family: SupplierFamily): FamilyConfig {
  return {
    family,
    navPath: NAV_PATHS[family],
    title: TITLES[family],
    module: SUPPLIER_FAMILY_MODULE[family],
    base: SUPPLIER_FAMILY_BASE[family],
    categories: SUPPLIER_FAMILY_CATEGORIES[family],
  };
}

export const FAMILY_CONFIG: Readonly<Record<SupplierFamily, FamilyConfig>> = {
  hotel: configFor("hotel"),
  transport: configFor("transport"),
  other: configFor("other"),
};

export const FAMILIES: readonly SupplierFamily[] = SUPPLIER_FAMILIES;

/** Hotels and transport have exactly one category, so the form fixes it. */
export function fixedCategoryOf(family: SupplierFamily): SupplierCategory | undefined {
  const categories = FAMILY_CONFIG[family].categories;
  return categories.length === 1 ? categories[0] : undefined;
}
