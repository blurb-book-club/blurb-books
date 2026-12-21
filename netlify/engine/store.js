/* ===================================================================
   store.js — the cupboard that isn't there.

   This file REPLACES the bookshop CRM's js/store.js, which keeps the
   shop's customers, settings and inventory in localStorage. On a server
   there is no localStorage and, more to the point, there is no shop:
   Blurb's members live in Supabase and are handed to the engine one at
   a time, already converted.

   So nothing here stores anything. These are the four functions
   matching.js imports, and they exist only so that the import at the
   top of matching.js resolves without that file being edited.

   Three of the four are never reached on Blurb's path:

     getCustomers   is only a default argument of allMatches() and
                    matchSummary(), which are dashboard functions. Blurb
                    calls matchesFor(customer) directly, one member at a
                    time, because the member arrives from a webhook
                    rather than from a list on a screen.

     getInventory   belong to the second-hand "want list" mode, where a
     saveInventory  shop registers arriving stock. Blurb is not a shop
                    and has no stock, so that whole branch is dead here.

   They throw rather than returning empty. An empty array would let a
   future change wander into the want-list path and quietly produce no
   recommendations at all, which is the kind of bug that looks like
   "nobody matched" for a month. A thrown error names the problem on the
   first run instead.
   =================================================================== */

/* The one function that IS reached, and the single reason it matters:
   matchesFor() branches on it. "newReleases" is the CRM's own default
   and the mode the author and genre scoring lives in. */
export const getSettings = () => ({ mode: "newReleases" });

const notHere = (what) => () => {
  throw new Error(
    `The recommendation engine asked for ${what}, which Blurb does not have. `
    + "Blurb calls matchesFor(member) one member at a time; the shop-wide "
    + "and want-list paths in matching.js are not used here.",
  );
};

export const getCustomers  = notHere("the customer list");
export const getInventory  = notHere("the second-hand inventory");
export const saveInventory = notHere("to write the second-hand inventory");

/* seed.js imports this one. Blurb never seeds demo customers. */
export const saveCustomers = notHere("to write the customer list");
