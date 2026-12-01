# 03 — App Flow · Pucho Order OS
## Pages
- **overview** `/` — Today's orders, what needs attention, and how the channels are doing
- **orders** `/orders` — Every order from Website, Zomato and Swiggy
- **kitchen** `/kitchen` — Confirmed orders to cook, oldest first
- **delivery** `/delivery` — Ready orders to take out
- **calls** `/calls` — Every AI confirmation call, its outcome and transcript
- **customers** `/customers` — Each customer's orders, spend and last order
- **menu** `/menu` — What the Telegram bot offers — item, category, price and whether it is available
- **tasks** `/tasks` — Kitchen and delivery to-dos, with owners and due dates
- **team** `/team` — Who works the outlet and who gets order alerts on WhatsApp
- **telegram** `/telegram` — Every customer conversation with the Telegram bot — current step, customer and last order
- **activity** `/activity` — Every automation event and failure, newest first
- **settings** `/settings` — Profile and password
- **users** `/users` — Everyone who can sign in, and what each role may open
## Navigation and look
Shell per portal: admin=sidebar (`src/config/design.js`); nav from `src/config/nav.js`; tone pucho, radius pucho, density comfortable, sidebar light (`src/config/tokens.css`); header title = active page label. Login → first permitted page. Roles: admin (*), kitchen (kitchen, tasks, settings), delivery (delivery, tasks, settings).
## Workflow wiring (screen → flow.action)
- Overview `/` → direct patch (Confirm order by hand)
- Orders `/orders` → direct patch (Confirm order by hand), direct patch (Cancel order)
- Kitchen `/kitchen` → `DELIVERY.ready` (Mark ready)
- Delivery `/delivery` → `DELIVERY.deliver` (Mark delivered)
- Confirmation calls `/calls` → no workflow
- Customers `/customers` → no workflow
- Menu `/menu` → direct insert (Add item), direct patch (Edit item)
- Tasks `/tasks` → direct insert (New task), direct patch (Edit task)
- Team & alerts `/team` → direct insert (Add team member), direct patch (Edit team member)
- Telegram chats `/telegram` → no workflow
- Activity `/activity` → no workflow
- Settings `/settings` → no workflow
- Users & roles `/users` → no workflow
## States
Every table: loading skeleton, empty state with CTA, search, filters, segments/period chips where declared, table/cards/kanban views where declared, export. Every modal: validation, pending label, toast, refresh.
