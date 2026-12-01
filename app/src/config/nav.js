// src/config/nav.js — generated from os.yaml portals[] + pages[]. ONE place: sidebar (with groups/children), header title/description, quick links, guards.
export const PORTALS = [{"id": "admin", "label": "Admin", "base": "/", "roles": ["admin", "kitchen", "delivery"]}];
export const NAV = [
  {
    "id": "overview",
    "portal": "admin",
    "path": "/",
    "label": "Overview",
    "icon": "LayoutDashboard",
    "desc": "Today's orders, what needs attention, and how the channels are doing",
    "kind": "overview"
  },
  {
    "id": "orders",
    "portal": "admin",
    "path": "/orders",
    "label": "Orders",
    "icon": "ShoppingBag",
    "desc": "Every order from Website, Zomato and Swiggy",
    "group": "Service"
  },
  {
    "id": "kitchen",
    "portal": "admin",
    "path": "/kitchen",
    "label": "Kitchen",
    "icon": "ChefHat",
    "desc": "Confirmed orders to cook, oldest first",
    "group": "Service"
  },
  {
    "id": "delivery",
    "portal": "admin",
    "path": "/delivery",
    "label": "Delivery",
    "icon": "Bike",
    "desc": "Ready orders to take out",
    "group": "Service"
  },
  {
    "id": "calls",
    "portal": "admin",
    "path": "/calls",
    "label": "Confirmation calls",
    "icon": "PhoneCall",
    "desc": "Every AI confirmation call, its outcome and transcript",
    "group": "Service"
  },
  {
    "id": "customers",
    "portal": "admin",
    "path": "/customers",
    "label": "Customers",
    "icon": "Users",
    "desc": "Each customer's orders, spend and last order",
    "group": "Service"
  },
  {
    "id": "menu",
    "portal": "admin",
    "path": "/menu",
    "label": "Menu",
    "icon": "UtensilsCrossed",
    "desc": "What the Telegram bot offers — item, category, price and whether it is available",
    "group": "Service"
  },
  {
    "id": "tasks",
    "portal": "admin",
    "path": "/tasks",
    "label": "Tasks",
    "icon": "ListTodo",
    "desc": "Kitchen and delivery to-dos, with owners and due dates",
    "group": "Team"
  },
  {
    "id": "team",
    "portal": "admin",
    "path": "/team",
    "label": "Team & alerts",
    "icon": "UserCog",
    "desc": "Who works the outlet and who gets order alerts on WhatsApp",
    "group": "Team"
  },
  {
    "id": "telegram",
    "portal": "admin",
    "path": "/telegram",
    "label": "Telegram chats",
    "icon": "MessageCircle",
    "desc": "Every customer conversation with the Telegram bot — current step, customer and last order",
    "group": "Team"
  },
  {
    "id": "activity",
    "portal": "admin",
    "path": "/activity",
    "label": "Activity",
    "icon": "Activity",
    "desc": "Every automation event and failure, newest first",
    "group": "Team"
  },
  {
    "id": "users",
    "portal": "admin",
    "path": "/users",
    "label": "Users & roles",
    "icon": "Users",
    "desc": "Everyone who can sign in, and what each role may open",
    "group": "Setup",
    "kind": "users",
    "subtitle": "Add people, reset passwords, change roles"
  },
  {
    "id": "settings",
    "portal": "admin",
    "path": "/settings",
    "label": "Settings",
    "icon": "Settings",
    "desc": "Profile and password",
    "kind": "settings"
  }
];
export function portalFor(pathname) {
  return [...PORTALS].sort((a, b) => b.base.length - a.base.length).find((p) => pathname === p.base || pathname.startsWith(p.base === '/' ? '/' : p.base + '/')) ?? PORTALS[0];
}
export function navFor(portalId) { return NAV.filter((n) => n.portal === portalId); }
export function metaForPath(pathname) {
  const hit = [...NAV].sort((a, b) => b.path.length - a.path.length).find((n) => pathname === n.path || (n.path !== '/' && pathname.startsWith(n.path + '/')));
  return hit ?? { label: 'Pucho Order OS', desc: '' };
}
