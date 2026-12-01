# Requirement traceability
Every client requirement and where the OS covers it. `scaffold_os.py` refuses to build while any row is empty.

| id | requirement | covered by |
|---|---|---|
| R1 | Orders from the restaurant's website land in one order list automatically | page orders; rule 1 |
| R2 | Zomato orders land in the same list automatically, normalised to the same fields | page orders; rule 1 |
| R3 | Swiggy orders land in the same list automatically, normalised to the same fields | page orders; rule 1 |
| R4 | The owner gets a WhatsApp for every new order with customer, items, total and address | rule 2 |
| R5 | The kitchen gets a WhatsApp heads-up for every new order, told to wait for confirmation | rule 2 |
| R6 | An AI call goes to the customer to confirm every new order | page calls; rule 3 |
| R7 | A confirmed order moves to Confirmed - Preparing and the kitchen gets a Start preparing WhatsApp | rule 4 |
| R8 | An unconfirmed order is marked Cancelled - Not Confirmed and the owner gets a WhatsApp | rule 4 |
| R9 | The kitchen marks a prepared order Ready | page kitchen; page kitchen › modal mark_ready; flow DELIVERY; rule 6 |
| R10 | Delivery staff mark an order Delivered from the console; the time and the person are recorded | page delivery; page delivery › modal deliver; flow DELIVERY; rule 6 |
| R11 | On delivery the customer gets a WhatsApp asking for a review, with the review link | page delivery; page delivery › modal deliver; flow DELIVERY |
| R12 | The owner sees orders today, awaiting confirmation, preparing, revenue, orders by channel, the last 7 days and what needs attention | page overview; page orders; header |
| R13 | Every confirmation call is listed with its outcome and transcript | page calls; rule 4 |
| R14 | A customer list shows each customer's orders, spend and last order | page customers |
| R15 | Tasks can be created, assigned, prioritised, dated, linked to an order and moved To Do, In Progress, Done | page tasks; page tasks › modal new_task; page tasks › modal edit_task |
| R16 | The owner keeps the team and who receives order alerts on WhatsApp | page team; page team › modal add_member; page team › modal edit_member |
| R17 | Every automation event and failure is visible in the console | page activity; rule 3; rule 4; header |
| R18 | The owner can confirm or cancel an order by hand when the call does not reach the customer | page overview › modal confirm; page orders; page orders › modal confirm; page orders › modal cancel; rule 6 |
| R19 | Customers place an order in the restaurant's Telegram bot, step by step: name, phone (Share-phone button), items from the menu, address, confirm. | page telegram; rule 5 |
| R20 | The owner keeps a menu (item, category, price, available); the bot offers only available items and the total is computed from menu prices. | page menu; page menu › modal add_item; page menu › modal edit_item |
| R21 | A confirmed Telegram order is saved as Channel Telegram, Status Confirmed - Preparing, and the customer gets a confirmation in Telegram. | rule 5 |
| R22 | Owner and Kitchen Telegram groups are told about every Telegram order (both-or-none, as for other channels). | rule 5 |
