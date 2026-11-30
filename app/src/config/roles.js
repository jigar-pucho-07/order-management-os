// src/config/roles.js — generated from os.yaml roles[].
export const ROLES = {"ADMIN": "admin", "KITCHEN": "kitchen", "DELIVERY": "delivery"};
export const ROLE_PERMISSIONS = {"admin": ["*"], "kitchen": ["kitchen", "tasks", "settings"], "delivery": ["delivery", "tasks", "settings"]};
export const ROLE_LABELS = {"admin": "Owner", "kitchen": "Kitchen", "delivery": "Delivery"};
export const ROLE_COLORS = {"admin": "bg-brand-600", "kitchen": "bg-amber-600", "delivery": "bg-emerald-600"};
export const ROLE_HOME = {"admin": "/", "kitchen": "/kitchen", "delivery": "/delivery"};
export const ROLE_DESC = {"admin": "Runs the outlet — sees every order, call, customer and alert", "kitchen": "Cooks confirmed orders and marks them ready", "delivery": "Takes ready orders out and marks them delivered"};   // plain-language access description shown in Settings (audit M12)
// v5.1: the pages Administrator's menu lists (os.yaml roles[admin].pages); null = every page. Access stays unrestricted.
export const ADMIN_MENU = null;
export function homeFor(role) { return ROLE_HOME[role] ?? '/'; }
