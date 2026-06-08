/**
 * Member id constants — a zero-dependency module so pages/routes can import the
 * active-member id without pulling in the full seed module (which imports node:fs
 * + the drizzle migrator and can't be bundled into a page).
 */

/**
 * The member Build, the Coach agent, and the safety graph operate on. Jordan is
 * the sole graph-resident member; the roster sample clients are members-table
 * rows only. The active-member reads MUST select this id explicitly — an
 * unordered `SELECT … LIMIT 1` against the multi-row members table could return a
 * client whose id sorts first, silently switching the active member (KTD-6).
 */
export const ACTIVE_MEMBER_ID = "mbr_01HX9JORDAN";
