# Telegram ordering — spec (owner decisions, 1 Dec 2026)

Customers order directly in a Telegram bot. Owner decisions: **guided steps with buttons** · **a Menu module** the bot validates
and prices against · **no AI call** (the customer's Confirm is the confirmation) · **app + database changes allowed**.

## Requirement lines (added to os.yaml)
- R19 Customers place an order in the restaurant's Telegram bot, step by step: name, phone (Share-phone button), items from the menu, address, confirm.
- R20 The owner keeps a menu (item, category, price, available); the bot offers only available items and the total is computed from menu prices.
- R21 A confirmed Telegram order is saved as Channel Telegram, Status Confirmed - Preparing, and the customer gets a confirmation in Telegram.
- R22 Owner and Kitchen Telegram groups are told about every Telegram order (both-or-none, as for other channels).

## Data (os.yaml → schema; one source of truth for the app agent and the flow agent)
**orders** — `Channel` one_of gains **Telegram** (DB CHECK updated); new column **Telegram_Chat_ID** (text, for messages back to the customer). Unchanged otherwise.

**menu_items** (new; id `Item_ID`, prefix `ITEM-`; title `Name`; status `Available` values [Yes, No])
| column | rule |
|---|---|
| Item_ID | id |
| Name | required, unique, ≤ 60 |
| Category | one_of [Mains, Breads, Rice, Starters, Sides, Desserts, Drinks] |
| Price_INR | number, positive |
| Available | one_of [Yes, No] |
| Sort_Order | integer, min 0 |

Seed (demo business Spice Route Kitchen — prices consistent with the seeded orders): Paneer Butter Masala 280 · Chicken Biryani 299 ·
Veg Thali 249 · Dal Khichdi 160 · Paneer Tikka 240 · Chicken Tikka Roll 170 · Butter Naan 45 · Tandoori Roti 25 · Jeera Rice 140 ·
Raita 60 · Papad 20 · Gulab Jamun 50 · Masala Chaas 40 (all Available Yes).

**telegram_sessions** (new; id `Session_ID`, prefix `TGS-`; title `Customer_Name`; status `Step`)
| column | rule |
|---|---|
| Session_ID | id |
| Chat_ID | required, unique (one conversation per Telegram chat) |
| Telegram_Name | text (the Telegram display name) |
| Step | one_of [name, phone, items, address, confirm, done] |
| Customer_Name / Customer_Phone / Delivery_Address | text; phone = Indian mobile rule (stored 91XXXXXXXXXX) |
| Cart | text ≤ 2000 — JSON `[{"item_id","name","qty","price"}]` written by the flow's CODE |
| Updated_At | datetime |
| Order_ID | text (last placed order) |

## App pages
- **Menu** (Service group, Owner only): table with search (Name), filter (Category, Available), Add item / Edit item (direct insert / patch), KPIs none or ≤ 2.
- **Telegram chats** (Team group, Owner only, read_only — the flow writes them): current step, customer, last order.
- Kitchen / Delivery pages unchanged; Telegram orders appear in Orders / Kitchen like any other (Channel tag "Telegram").

## Flow TELEGRAM_ORDER (custom pipeline, tools/build_order_flows.py)
Trigger: `@puchoaistudio/tool-telegram-bot` `new_telegram_message` (bot connection). One message per run.
1. constants (app URL, inbound token, Telegram owner + kitchen group chat ids, limits).
2. read the session for this chat (GET /api/data/telegram_sessions) and the menu (GET /api/data/menu_items) — http, failureMode continue_all.
3. CODE `step_converse` — the whole conversation as a state machine (deterministic, no AI):
   `/start` or no session → ask name · name → ask phone with a **Share phone** reply-keyboard button (`request_contact`) (typed Indian mobile also accepted) ·
   phone → show the menu (numbered list + reply-keyboard of available items) · items: tap an item (adds 1) or type `2 x Butter Naan` / `3 4` (item number + qty);
   buttons **Done** / **Clear** / **Cancel** · Done (cart not empty) → ask address · address → summary with total (code: Σ qty × menu price) and **Confirm** / **Cancel** ·
   Confirm → place the order · Cancel / `/cancel` at any step → reset · anything unexpected → repeat the current question.
   Limits: ≤ 20 lines, qty 1–20 per line, name ≤ 80, address ≤ 200; only Available items; HTML-escape every customer value in replies.
4. router on step_converse's `action`: **reply** (save session → send the reply) · **place** (save order → save session done → activity → Telegram customer confirmation → Telegram kitchen → Telegram owner → Return) ·
   **refused** (order save non-2xx → activity Error → tell the customer "sorry, please try again / call us" → Return).
5. The order row: Channel Telegram, Channel_Order_Ref `TG-<chat_id>-<session update>` (unique; a Telegram retry of the same update → 409 → treated as already placed), Customer_Name, Customer_Phone, Items_Summary ("2x Paneer Butter Masala, 4x Butter Naan"),
   Total_INR (code), Delivery_Address, Status **Confirmed - Preparing**, Confirmed_At now, Telegram_Chat_ID, Review_Sent No.
Rules kept from the other flows: no continueOnFailure anywhere; every http step failureMode continue_all; Telegram sends last after every write; both-or-none group alerts; ≤ 14 steps per path; every path ends in a Return; no router inside a router.
