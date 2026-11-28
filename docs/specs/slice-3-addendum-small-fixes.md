# Spec addendum — v5.26 small fixes (ride along with Roles Slice 3)

**Target version:** v5.26, together with `slice-3-enforcement-settings-split.md` (read that spec first; this addendum adds to it and changes nothing in it) · **Written:** 2026-11-28 · **Status:** decided by Kevin 2026-11-28; awaiting "okay to build"

Kevin's instruction 2026-11-28: fold these three into the v5.26 build. Build only what is listed here. Anything else goes back to Kevin.

## A. Permissions tab layout fix (found in v5.25 QC, 2026-11-28)

**Problem:** In the Permissions tab Templates table, the QuickBooks checkbox wraps under each Field Tech dropdown and its "QuickBooks" label is clipped at the right edge. Cause: the global rule in `index.html` (`input,select,textarea{width:100%;padding:10px 12px}`) applies to the checkbox inside `.perm-qb`.

**Fix (in `app-permissions.js` only):**
- `.perm-qb input[type=checkbox]{width:auto;padding:0;margin:0 4px 0 0;vertical-align:middle}` and keep the label on one line next to the dropdown.
- Check the same global rule is not breaking the Users grid popover (`.perm-pop`) checkboxes or selects, and the "Show inactive" toggle.
- Check at mobile and desktop widths; the table must not need horizontal scrolling at desktop width.

## B. Desktop parts row matches mobile

Source: Open Items Doc, Inbox row dated 2026-11-28 ("Small fix: desktop parts row matches mobile"). Kevin chose option A on 2026-11-28.

**Problem:** The desktop work order parts row has no Type, Vendor, Invoice # or Billable. `dtSavePartsRow` and `dtPartsEditRow` in `app-core.js` hard-code `transaction_type` 'service' and `billable` true, so editing a mobile-entered vendor bill on desktop flips it to Service.

**Build:**
1. Add Type, Vendor, Invoice # and Billable to the desktop parts row (new, edit and read rows), matching mobile. The desktop layout has room for a box or two.
2. Type defaults to Service. Selectable by typing a letter: **S** Service, **V** Vendor Bill, **C** Credit, so keyboard entry keeps flowing. No other option in the list may start with S, V or C.
3. Service hides Vendor, Invoice # and Cost, as mobile does.
4. Editing must not change fields the row does not show: keep `transaction_type`, `billable` and `truck_stock` exactly as stored unless the user changed them.
5. Header row, read row, edit row and deleted row change together. Move tab-to-save to the new last field.
6. New code goes in a new module file if it is more than the small row changes; do not grow `app-core.js` beyond the row functions. Comment out, never delete, any replaced code with the MOVED TO note.

**QC:** enter a vendor bill on mobile, open it on desktop, edit only the description, save: Type, Vendor, Invoice # and Billable are unchanged. Enter on desktop, open on mobile: same. Letter keys S, V, C set Type. Service hides Vendor, Invoice # and Cost.

### B2. Data fix: restore 2 flipped line items

Restore `transaction_type` to `vendor_bill` on two `line_items` rows flipped on 2026-09-29:
- `ae42bf7e-3f0a-4858-a517-5b99d3482288` (work order P26182, invoice 27797685)
- `dda9e9b8-1276-4a5c-9316-3a7a560d3db6` (work order P26405, invoice 21919764-00)

The audit log shows no other flips and no billable false-to-true flips. No schema change. Before running: Kevin confirms the latest Supabase daily backup; copy the 2 rows into the `backup_` schema; write and syntax-check the rollback file first (set the 2 rows back to their current values). Run as its own transaction, separate from the slice 3 policy migration, so each has its own rollback.

## C. Milestones button position

Source: Open Items Doc, Inbox row dated 2026-11-19. In the work order form milestone editor (`app-quoted-billing.js`, the draft table renderer that ends with the `+ Add milestone` button, about line 977): move **+ Add milestone** from below the list to above it, next to a **Milestones** heading. Button move only, no summary line. Behavior of `qbDraftAdd()` unchanged.

**QC:** add, edit and delete milestones on a quoted work order; totals and the Finalize state behave as before.

## Rollback

- App: redeploy the version recorded in the CHANGELOG entry (v5.25 at 5e29da0, or the v5.26 pre-build commit). A, B (code) and C are code only.
- Data (B2): the rollback file restores the 2 rows from the `backup_` copy. Cost: none beyond re-flipping two rows.
- Because these ride in the same build as slice 3, record in the CHANGELOG entry which commits belong to which part so any one can be reverted alone.

## Deviation reporting

If the build skips, changes or adds anything here, say so in the CHANGELOG entry and tell Kevin.
