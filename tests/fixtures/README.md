# Page fixtures

`pages/syndicate-production.html` retains all 111 production property links from
the supplied `/syndicate.php?id=6001&page=own` capture. `pages/property-salary.html`
retains the property heading, capacity, and work bonus from `/object.php?id=21453`.
Account navigation, owner details, timers, scripts, and unrelated sections are removed.

`pages/ops-archive.html` retains the family tabs, a mission-card heading, and five archive entries from
the supplied `/ops.php?cls=warehouse&fam=terminals` capture for OpsStats.
Account content, signed forms, game scripts, inline handlers, and extension
controls are removed. Hidden class/family inputs retain the parser context;
the mission's raid and reconnaissance AP costs are retained for per-AP statistics.

`pages/realty-shops.html` keeps the realty heading and property links from the
supplied `info.realty.php?id=1736883` capture, including all 12 shops. Account
navigation, inventories, scripts, extension controls, balances, lease details,
and custom property names are removed or replaced with placeholders.

`pages/property-edit-accessories.html` retains the money heading and shop form
from the supplied accessory-shop capture (`objectedit.php?id=118340`). Scripts,
account sections, volatile lock tokens, and extension controls are removed.

`pages/questlog.html` retains the available-operations heading, layout styles,
and operation cards from the supplied `questlog.php?id=<id>` capture. Account
content, scripts, quest history, and personal skill/progress values are removed.

`pages/market-no-offers.html` retains the market search summary, base price,
state shop delivery price, and empty player-offer table from the supplied
`market.php?buy=1&item_id=ulr338` capture. Account content, scripts, favorite
tokens, and extension controls are removed; the seller name is anonymized.

`pages/ops.html` retains the available-operations heading, layout styles, and
operation cards from the supplied `/ops.php` capture for the quest-set shortcut.
Scripts, surrounding account content, and player progress have been removed.

`pages/property-edit.html` is a sanitized UTF-8 fixture extracted from a real
`objectedit.php` capture. It keeps the description, money-management, and shop
special-settings forms used by the extension.

`pages/storage.html` retains the private-house heading and complete resource
withdrawal table from the supplied `object.php` capture. Owner details and
extension controls are removed, and the object id is replaced with a placeholder.

The capture was sanitized by removing scripts, unrelated page sections,
extension-generated controls, identifying object data, and volatile lock
tokens. Form actions were normalized to the path returned by the live DOM.

When refreshing a fixture, review the HTML diff before replacing it, update
`capturedAt` in `pages.json`, and run `npm test`. Never commit authentication
tokens, cookies, private messages, or other player-specific content.
