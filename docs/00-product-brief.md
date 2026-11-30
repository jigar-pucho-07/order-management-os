# Product brief — Pucho Order OS

**Segment.** Indian restaurants and cloud kitchens that take delivery orders from their own website, Zomato and Swiggy
(one outlet, 30–300 orders a day, an owner, a kitchen lead and 1–5 delivery staff).

**First buyers (typical).** Owner-run cloud kitchens in Pune / Mumbai / Bengaluru already running the n8n prototype
"Order Management System — Website + Zomato + Swiggy" and the "THE PASS — Operations Console" mock-up.

**Jobs, in the buyers' words** (from the n8n flow notes and the console):
- "Order aata hai Website / Zomato / Swiggy se" — every order, from every channel, in one list.
- "WhatsApp update Owner ko + Kitchen staff ko" — owner and kitchen hear about each new order at once.
- "Sarvam AI call jata hai customer ko order confirm karne ke liye" — an AI call confirms the order with the customer.
- "Customer confirm kare → Kitchen ko 'Start Preparing'" — the kitchen cooks only confirmed orders.
- "Customer confirm na kare → Owner ko 'Cancelled'" — the owner hears about every unconfirmed order.
- "Order deliver hone par → Customer ko review WhatsApp message" — every delivered customer is asked for a review.
- Console: Needs attention, Orders by channel, Orders — last 7 days, Recent activity, Confirmation calls with transcript,
  Customers with order history, Tasks (To Do / In Progress / Done), Team.
- "Node failed at … Order ID" (Telegram alert) — the owner sees when an automation fails.

**Invented demo business.** *Spice Route Kitchen*, a cloud kitchen in Baner, Pune — owner Anjali Kulkarni, kitchen lead
Ramesh Pawar, delivery Imran Shaikh and Sagar Jadhav. Every seeded order, customer and call is invented.

**Not for v1.** Live Zomato / Swiggy partner APIs (signed access needed), menu & inventory, payments, rider tracking,
multi-outlet, Telegram alerts (replaced by the in-app activity log and bell).

## Requirement lines
| id | requirement |
|---|---|
| R1 | Orders from the restaurant's website land in one order list automatically |
| R2 | Zomato orders land in the same list automatically, normalised to the same fields |
| R3 | Swiggy orders land in the same list automatically, normalised to the same fields |
| R4 | The owner gets a WhatsApp for every new order with customer, items, total and address |
| R5 | The kitchen gets a WhatsApp heads-up for every new order, told to wait for confirmation |
| R6 | An AI call goes to the customer to confirm every new order |
| R7 | A confirmed order moves to Confirmed - Preparing and the kitchen gets a "Start preparing" WhatsApp |
| R8 | An unconfirmed order is marked Cancelled - Not Confirmed and the owner gets a WhatsApp |
| R9 | The kitchen marks a prepared order Ready |
| R10 | Delivery staff mark an order Delivered from the console; the time and the person are recorded |
| R11 | On delivery the customer gets a WhatsApp asking for a review, with the review link |
| R12 | The owner sees orders today, awaiting confirmation, preparing, revenue, orders by channel, the last 7 days and what needs attention |
| R13 | Every confirmation call is listed with its outcome and transcript |
| R14 | A customer list shows each customer's orders, spend and last order |
| R15 | Tasks can be created, assigned, prioritised, dated, linked to an order and moved To Do → In Progress → Done |
| R16 | The owner keeps the team and who receives order alerts on WhatsApp |
| R17 | Every automation event and failure is visible in the console (activity log, bell) |
| R18 | The owner can confirm or cancel an order by hand when the call does not reach the customer |

## Gaps (material unknowns)
- G1 Zomato / Swiggy webhook payload shape (assumed from the n8n Code nodes) — confirm with one real partner payload.
- G2 Sarvam bridge contract: `POST <bridge>/api/sarvam/initiate-call` in, `{order_id, confirmed, transcript…}` callback out (from the n8n).
- G3 Approved WhatsApp template for the review request (outside the 24-hour window).
