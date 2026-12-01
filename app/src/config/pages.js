// src/config/pages.js — generated from os.yaml pages[]. Do not edit; edit os.yaml.
export const PAGES = [
  {
    "id": "overview",
    "kind": "overview",
    "route": "/",
    "label": "Overview",
    "icon": "LayoutDashboard",
    "desc": "Today's orders, what needs attention, and how the channels are doing",
    "greeting": "Here is how service is going.",
    "covers": [
      "R12"
    ],
    "quick_links": false,
    "kpis": [
      {
        "metric": "orders_today",
        "entity": "orders",
        "label": "Orders today",
        "tone": "auto",
        "icon": "ShoppingBag",
        "formula": "count where Placed_At in last 1 days",
        "filter": "Placed_At in last 1 days",
        "alert": false
      },
      {
        "metric": "awaiting",
        "entity": "orders",
        "label": "Awaiting confirmation",
        "tone": "warn",
        "icon": "PhoneCall",
        "formula": "count where Status in [New, Calling]",
        "filter": "Status in [New, Calling]",
        "alert": true
      },
      {
        "metric": "preparing",
        "entity": "orders",
        "label": "Preparing",
        "tone": "auto",
        "icon": "ChefHat",
        "formula": "count where Status=Confirmed - Preparing",
        "filter": "Status=Confirmed - Preparing",
        "alert": false
      },
      {
        "metric": "revenue_today",
        "entity": "orders",
        "label": "Revenue today",
        "tone": "auto",
        "icon": "IndianRupee",
        "formula": "sum Total_INR where Placed_At in last 1 days and Status not in [Cancelled - Not Confirmed]",
        "filter": "Placed_At in last 1 days and Status not in [Cancelled - Not Confirmed]",
        "format": "money",
        "alert": false
      }
    ],
    "queues": [
      {
        "metric": "awaiting",
        "action": "confirm",
        "action_label": "Confirm",
        "sub": "Items_Summary",
        "link": "/orders",
        "entity": "orders",
        "label": "Awaiting confirmation",
        "tone": "warn",
        "icon": "PhoneCall",
        "where": "Status in [New, Calling]"
      },
      {
        "metric": "errors_open",
        "link": "/activity",
        "entity": "activity",
        "label": "Automation errors",
        "tone": "bad",
        "icon": "AlertTriangle",
        "where": "Level=Error and At in last 7 days"
      }
    ],
    "charts": [
      {
        "id": "ov-7d",
        "type": "trend",
        "title": "Orders by day",
        "entity": "orders",
        "date": "Placed_At",
        "series": [
          "Channel"
        ],
        "days": 7
      },
      {
        "id": "ov-channel",
        "type": "breakdown",
        "title": "Orders by channel",
        "entity": "orders",
        "group": "Channel",
        "sum": "Total_INR"
      }
    ],
    "recent": {
      "title": "Recent activity",
      "entity": "activity",
      "date": "At",
      "limit": 6,
      "link": "/activity",
      "columns": [
        {
          "key": "Event",
          "type": "text",
          "sub": "Order_ID",
          "grow": true
        },
        {
          "key": "Level",
          "type": "badge"
        }
      ]
    },
    "modals": [
      {
        "id": "confirm",
        "kind": "status",
        "title": "Confirm order by hand",
        "direct": "patch",
        "entity": "orders",
        "covers": [
          "R18"
        ],
        "summary": [
          "Customer_Name",
          "Items_Summary",
          "Total_INR"
        ],
        "submit": "Confirm — kitchen starts",
        "success": "Order confirmed — it is in the kitchen queue",
        "fields": [
          {
            "key": "Status",
            "label": "Status",
            "type": "select",
            "options": [
              "Confirmed - Preparing"
            ],
            "default": "Confirmed - Preparing",
            "required": true
          },
          {
            "key": "Notes",
            "label": "Note",
            "type": "text",
            "placeholder": "e.g. Customer confirmed on a call-back"
          }
        ]
      }
    ],
    "portal": "admin"
  },
  {
    "id": "orders",
    "group": "Service",
    "route": "/orders",
    "label": "Orders",
    "icon": "ShoppingBag",
    "desc": "Every order from Website, Zomato and Swiggy",
    "entity": "orders",
    "covers": [
      "R1",
      "R2",
      "R3",
      "R12",
      "R18"
    ],
    "blocks": [
      {
        "type": "kpis",
        "kpis": [
          {
            "metric": "awaiting",
            "entity": "orders",
            "label": "Awaiting confirmation",
            "tone": "warn",
            "icon": "PhoneCall",
            "formula": "count where Status in [New, Calling]",
            "filter": "Status in [New, Calling]",
            "alert": true
          },
          {
            "metric": "preparing",
            "entity": "orders",
            "label": "Preparing",
            "tone": "auto",
            "icon": "ChefHat",
            "formula": "count where Status=Confirmed - Preparing",
            "filter": "Status=Confirmed - Preparing",
            "alert": false
          },
          {
            "metric": "ready",
            "entity": "orders",
            "label": "Ready to go",
            "tone": "info",
            "icon": "PackageCheck",
            "formula": "count where Status=Ready",
            "filter": "Status=Ready",
            "alert": false
          },
          {
            "metric": "cancelled_7d",
            "entity": "orders",
            "label": "Cancelled this week",
            "tone": "bad",
            "icon": "XCircle",
            "formula": "count where Status=Cancelled - Not Confirmed and Placed_At in last 7 days",
            "filter": "Status=Cancelled - Not Confirmed and Placed_At in last 7 days",
            "alert": true
          }
        ],
        "id": "orders-kpis"
      },
      {
        "type": "table",
        "segments": {
          "column": "Status"
        },
        "columns": [
          {
            "key": "Order_ID",
            "type": "id"
          },
          {
            "key": "Customer_Name",
            "header": "Customer",
            "type": "text",
            "sub": "Customer_Phone"
          },
          {
            "key": "Channel",
            "type": "tag"
          },
          {
            "key": "Items_Summary",
            "header": "Items",
            "type": "truncate"
          },
          {
            "key": "Total_INR",
            "header": "Total",
            "type": "money"
          },
          {
            "key": "Status",
            "type": "badge"
          },
          {
            "key": "Placed_At",
            "header": "Placed",
            "type": "date",
            "time": true
          }
        ],
        "search": [
          "Order_ID",
          "Customer_Name",
          "Customer_Phone",
          "Channel_Order_Ref",
          "Items_Summary"
        ],
        "filters": [
          "Channel"
        ],
        "period": {
          "column": "Placed_At"
        },
        "actions": {
          "row": [
            "confirm",
            "cancel"
          ]
        },
        "action_when": {
          "confirm": "Status in [New, Calling]",
          "cancel": "Status in [New, Calling, Confirmed - Preparing]"
        },
        "drawer": {
          "title_column": "Customer_Name",
          "tabs": [
            {
              "label": "Order",
              "sections": [
                {
                  "type": "fields",
                  "columns": [
                    "Order_ID",
                    "Channel",
                    "Channel_Order_Ref",
                    "Customer_Phone",
                    "Items_Summary",
                    "Total_INR",
                    "Delivery_Address",
                    "Status",
                    "Confirmed_At",
                    "Delivered_At",
                    "Delivered_By",
                    "Review_Sent",
                    "Cancel_Reason",
                    "Notes"
                  ],
                  "hide_empty": true
                }
              ]
            },
            {
              "label": "Calls",
              "sections": [
                {
                  "type": "related",
                  "entity": "calls",
                  "by": "Order_ID",
                  "title": "Confirmation calls",
                  "columns": [
                    "Call_ID",
                    "Outcome",
                    "Duration_Sec",
                    "Requested_At"
                  ]
                }
              ]
            },
            {
              "label": "Activity",
              "sections": [
                {
                  "type": "related",
                  "entity": "activity",
                  "by": "Order_ID",
                  "title": "What happened",
                  "columns": [
                    "At",
                    "Event",
                    "Level"
                  ]
                }
              ]
            }
          ]
        },
        "empty": {
          "title": "No orders yet",
          "reason": "Orders arrive here automatically from your website, Zomato and Swiggy."
        },
        "id": "orders-table"
      }
    ],
    "modals": [
      {
        "id": "confirm",
        "kind": "status",
        "title": "Confirm order by hand",
        "direct": "patch",
        "covers": [
          "R18"
        ],
        "summary": [
          "Customer_Name",
          "Items_Summary",
          "Total_INR"
        ],
        "submit": "Confirm — kitchen starts",
        "success": "Order confirmed — it is in the kitchen queue",
        "fields": [
          {
            "key": "Status",
            "label": "Status",
            "type": "select",
            "options": [
              "Confirmed - Preparing"
            ],
            "default": "Confirmed - Preparing",
            "required": true
          },
          {
            "key": "Notes",
            "label": "Note",
            "type": "text",
            "placeholder": "e.g. Customer confirmed on a call-back"
          }
        ]
      },
      {
        "id": "cancel",
        "kind": "status",
        "title": "Cancel order",
        "direct": "patch",
        "covers": [
          "R18"
        ],
        "summary": [
          "Customer_Name",
          "Items_Summary",
          "Total_INR"
        ],
        "submit": "Cancel order",
        "success": "Order cancelled",
        "fields": [
          {
            "key": "Status",
            "label": "Status",
            "type": "select",
            "options": [
              "Cancelled - Not Confirmed"
            ],
            "default": "Cancelled - Not Confirmed",
            "required": true
          },
          {
            "key": "Cancel_Reason",
            "label": "Reason",
            "type": "select",
            "options": [
              "Customer did not confirm on the call",
              "Customer asked to cancel",
              "Item not available",
              "Outside delivery area"
            ],
            "required": true
          }
        ]
      }
    ],
    "portal": "admin"
  },
  {
    "id": "kitchen",
    "group": "Service",
    "route": "/kitchen",
    "label": "Kitchen",
    "icon": "ChefHat",
    "desc": "Confirmed orders to cook, oldest first",
    "entity": "orders",
    "covers": [
      "R9"
    ],
    "blocks": [
      {
        "type": "kpis",
        "kpis": [
          {
            "metric": "preparing",
            "entity": "orders",
            "label": "Preparing",
            "tone": "auto",
            "icon": "ChefHat",
            "formula": "count where Status=Confirmed - Preparing",
            "filter": "Status=Confirmed - Preparing",
            "alert": false
          },
          {
            "metric": "awaiting",
            "entity": "orders",
            "label": "Awaiting confirmation",
            "tone": "warn",
            "icon": "PhoneCall",
            "formula": "count where Status in [New, Calling]",
            "filter": "Status in [New, Calling]",
            "alert": true
          }
        ],
        "id": "kitchen-kpis"
      },
      {
        "type": "table",
        "label": "To cook",
        "where": "Status=Confirmed - Preparing",
        "columns": [
          {
            "key": "Order_ID",
            "type": "id"
          },
          {
            "key": "Items_Summary",
            "header": "Items",
            "type": "text",
            "grow": true
          },
          {
            "key": "Channel",
            "type": "tag"
          },
          {
            "key": "Confirmed_At",
            "header": "Confirmed",
            "type": "date",
            "time": true
          },
          {
            "key": "Status",
            "type": "badge"
          }
        ],
        "search": [
          "Order_ID",
          "Items_Summary"
        ],
        "actions": {
          "row": [
            "mark_ready"
          ]
        },
        "views": [
          "cards",
          "table"
        ],
        "card": {
          "title": "Order_ID",
          "subtitle": [
            "Channel"
          ],
          "badge": "Status",
          "fields": [
            {
              "key": "Items_Summary",
              "label": "Items",
              "icon": "UtensilsCrossed"
            },
            {
              "key": "Confirmed_At",
              "label": "Confirmed",
              "icon": "Clock"
            }
          ],
          "actions": [
            "mark_ready"
          ]
        },
        "empty": {
          "title": "Nothing to cook",
          "reason": "Orders appear here as soon as the customer confirms on the call."
        },
        "id": "kitchen-table"
      }
    ],
    "modals": [
      {
        "id": "mark_ready",
        "kind": "status",
        "title": "Mark ready",
        "flow": "DELIVERY",
        "action": "ready",
        "covers": [
          "R9"
        ],
        "summary": [
          "Order_ID",
          "Items_Summary"
        ],
        "pass": [
          "Order_ID"
        ],
        "submit": "Ready for pickup",
        "success": "Marked ready — delivery can take it",
        "fields": []
      }
    ],
    "portal": "admin"
  },
  {
    "id": "delivery",
    "group": "Service",
    "route": "/delivery",
    "label": "Delivery",
    "icon": "Bike",
    "desc": "Ready orders to take out",
    "entity": "orders",
    "covers": [
      "R10",
      "R11"
    ],
    "blocks": [
      {
        "type": "kpis",
        "kpis": [
          {
            "metric": "ready",
            "entity": "orders",
            "label": "Ready to go",
            "tone": "info",
            "icon": "PackageCheck",
            "formula": "count where Status=Ready",
            "filter": "Status=Ready",
            "alert": false
          },
          {
            "label": "Delivered today",
            "formula": "count where Status=Delivered and Delivered_At in last 1 days",
            "icon": "CheckCircle2",
            "entity": "orders"
          }
        ],
        "id": "delivery-kpis"
      },
      {
        "type": "table",
        "label": "Ready to deliver",
        "where": "Status=Ready",
        "columns": [
          {
            "key": "Order_ID",
            "type": "id"
          },
          {
            "key": "Customer_Name",
            "header": "Customer",
            "type": "text",
            "sub": "Customer_Phone"
          },
          {
            "key": "Delivery_Address",
            "header": "Address",
            "type": "truncate"
          },
          {
            "key": "Total_INR",
            "header": "Collect",
            "type": "money"
          },
          {
            "key": "Status",
            "type": "badge"
          }
        ],
        "search": [
          "Order_ID",
          "Customer_Name",
          "Delivery_Address"
        ],
        "actions": {
          "row": [
            "deliver"
          ]
        },
        "views": [
          "cards",
          "table"
        ],
        "card": {
          "title": "Customer_Name",
          "subtitle": [
            "Order_ID"
          ],
          "badge": "Status",
          "fields": [
            {
              "key": "Delivery_Address",
              "label": "Address",
              "icon": "MapPin"
            },
            {
              "key": "Customer_Phone",
              "label": "Phone",
              "icon": "Phone"
            },
            {
              "key": "Total_INR",
              "label": "Collect",
              "icon": "IndianRupee"
            }
          ],
          "actions": [
            "deliver"
          ]
        },
        "empty": {
          "title": "Nothing ready yet",
          "reason": "Orders appear here when the kitchen marks them ready."
        },
        "id": "delivery-table"
      }
    ],
    "modals": [
      {
        "id": "deliver",
        "kind": "status",
        "title": "Mark delivered",
        "flow": "DELIVERY",
        "action": "deliver",
        "covers": [
          "R10",
          "R11"
        ],
        "summary": [
          "Customer_Name",
          "Delivery_Address"
        ],
        "pass": [
          "Order_ID"
        ],
        "submit": "Delivered — ask for a review",
        "pending": "Sending the review request…",
        "success": "Delivered — review request sent on WhatsApp",
        "fields": [
          {
            "key": "Delivered_By",
            "label": "Delivered by",
            "type": "select",
            "options_from": "team.Name",
            "required": true
          }
        ]
      }
    ],
    "portal": "admin"
  },
  {
    "id": "calls",
    "group": "Service",
    "route": "/calls",
    "label": "Confirmation calls",
    "icon": "PhoneCall",
    "desc": "Every AI confirmation call, its outcome and transcript",
    "entity": "calls",
    "covers": [
      "R6",
      "R13"
    ],
    "read_only": "Calls are written by the Sarvam bridge through the CALL_RESULT flow; nobody edits a call record.",
    "blocks": [
      {
        "type": "kpis",
        "kpis": [
          {
            "label": "Calls today",
            "formula": "count where Requested_At in last 1 days",
            "icon": "PhoneCall",
            "entity": "calls"
          },
          {
            "label": "Confirmed",
            "formula": "count where Outcome=Confirmed and Requested_At in last 7 days",
            "icon": "CheckCircle2",
            "entity": "calls"
          },
          {
            "label": "Not confirmed",
            "formula": "count where Outcome in [Not Confirmed, Failed] and Requested_At in last 7 days",
            "icon": "PhoneMissed",
            "entity": "calls"
          }
        ],
        "id": "calls-kpis"
      },
      {
        "type": "table",
        "segments": {
          "column": "Outcome"
        },
        "columns": [
          {
            "key": "Call_ID",
            "type": "id"
          },
          {
            "key": "Customer_Name",
            "header": "Customer",
            "type": "text",
            "sub": "Customer_Phone"
          },
          {
            "key": "Order_ID",
            "header": "Order",
            "type": "text"
          },
          {
            "key": "Outcome",
            "type": "badge"
          },
          {
            "key": "Duration_Sec",
            "header": "Seconds",
            "type": "number"
          },
          {
            "key": "Requested_At",
            "header": "Called",
            "type": "date",
            "time": true
          }
        ],
        "search": [
          "Call_ID",
          "Order_ID",
          "Customer_Name",
          "Customer_Phone"
        ],
        "drawer": {
          "title_column": "Customer_Name",
          "sections": [
            {
              "type": "fields",
              "columns": [
                "Order_ID",
                "Customer_Phone",
                "Language",
                "Outcome",
                "Completed_At",
                "Duration_Sec"
              ],
              "hide_empty": true
            },
            {
              "type": "callout",
              "column": "Transcript",
              "title": "Call transcript",
              "tone": "neutral"
            }
          ]
        },
        "empty": {
          "title": "No calls yet",
          "reason": "A confirmation call is placed for every new order."
        },
        "id": "calls-table"
      }
    ],
    "portal": "admin"
  },
  {
    "id": "customers",
    "group": "Service",
    "route": "/customers",
    "label": "Customers",
    "icon": "Users",
    "desc": "Each customer's orders, spend and last order",
    "entity": "orders",
    "covers": [
      "R14"
    ],
    "read_only": "Customers are the people behind the orders; the list is built from the orders themselves.",
    "blocks": [
      {
        "type": "table",
        "views": [
          "grouped",
          "table"
        ],
        "group": {
          "by": "Customer_Name",
          "count": "orders",
          "label": "{v}",
          "summary": [
            {
              "label": "Spend",
              "sum": "Total_INR",
              "format": "money"
            }
          ]
        },
        "columns": [
          {
            "key": "Order_ID",
            "type": "id"
          },
          {
            "key": "Customer_Phone",
            "header": "Phone",
            "type": "text"
          },
          {
            "key": "Channel",
            "type": "tag"
          },
          {
            "key": "Items_Summary",
            "header": "Items",
            "type": "truncate"
          },
          {
            "key": "Total_INR",
            "header": "Total",
            "type": "money"
          },
          {
            "key": "Status",
            "type": "badge"
          },
          {
            "key": "Placed_At",
            "header": "Placed",
            "type": "date"
          }
        ],
        "search": [
          "Customer_Name",
          "Customer_Phone"
        ],
        "filters": [
          "Channel"
        ],
        "id": "customers-table"
      }
    ],
    "portal": "admin"
  },
  {
    "id": "menu",
    "group": "Service",
    "route": "/menu",
    "label": "Menu",
    "icon": "UtensilsCrossed",
    "desc": "What the Telegram bot offers — item, category, price and whether it is available",
    "entity": "menu_items",
    "covers": [
      "R20"
    ],
    "blocks": [
      {
        "type": "table",
        "columns": [
          {
            "key": "Name",
            "type": "text",
            "sub": "Item_ID",
            "grow": true
          },
          {
            "key": "Category",
            "type": "tag"
          },
          {
            "key": "Price_INR",
            "header": "Price",
            "type": "money"
          },
          {
            "key": "Available",
            "type": "badge"
          },
          {
            "key": "Sort_Order",
            "header": "Order",
            "type": "number"
          }
        ],
        "search": [
          "Name"
        ],
        "filters": [
          "Category",
          "Available"
        ],
        "actions": {
          "header": [
            "add_item"
          ],
          "row": [
            "edit_item"
          ]
        },
        "empty": {
          "title": "No menu items",
          "reason": "Add the dishes the Telegram bot should offer.",
          "action": "add_item"
        },
        "id": "menu-table"
      }
    ],
    "modals": [
      {
        "id": "add_item",
        "kind": "create",
        "title": "Add item",
        "direct": "insert",
        "covers": [
          "R20"
        ],
        "primary": true,
        "submit": "Add item",
        "success": "Menu item added",
        "fields": [
          {
            "key": "Name",
            "label": "Name",
            "type": "text",
            "required": true,
            "placeholder": "e.g. Paneer Butter Masala"
          },
          {
            "key": "Category",
            "label": "Category",
            "type": "select",
            "options": [
              "Mains",
              "Breads",
              "Rice",
              "Starters",
              "Sides",
              "Desserts",
              "Drinks"
            ],
            "required": true
          },
          {
            "key": "Price_INR",
            "label": "Price (₹)",
            "type": "number",
            "required": true
          },
          {
            "key": "Available",
            "label": "Available",
            "type": "select",
            "options": [
              "Yes",
              "No"
            ],
            "default": "Yes",
            "required": true
          },
          {
            "key": "Sort_Order",
            "label": "Sort order",
            "type": "number"
          }
        ]
      },
      {
        "id": "edit_item",
        "kind": "edit",
        "title": "Edit item",
        "direct": "patch",
        "covers": [
          "R20"
        ],
        "summary": [
          "Name"
        ],
        "fields": [
          {
            "key": "Name",
            "label": "Name",
            "type": "text",
            "required": true
          },
          {
            "key": "Category",
            "label": "Category",
            "type": "select",
            "options": [
              "Mains",
              "Breads",
              "Rice",
              "Starters",
              "Sides",
              "Desserts",
              "Drinks"
            ]
          },
          {
            "key": "Price_INR",
            "label": "Price (₹)",
            "type": "number"
          },
          {
            "key": "Available",
            "label": "Available",
            "type": "select",
            "options": [
              "Yes",
              "No"
            ]
          },
          {
            "key": "Sort_Order",
            "label": "Sort order",
            "type": "number"
          }
        ]
      }
    ],
    "portal": "admin"
  },
  {
    "id": "tasks",
    "group": "Team",
    "route": "/tasks",
    "label": "Tasks",
    "icon": "ListTodo",
    "desc": "Kitchen and delivery to-dos, with owners and due dates",
    "entity": "tasks",
    "covers": [
      "R15"
    ],
    "blocks": [
      {
        "type": "table",
        "views": [
          "kanban",
          "table"
        ],
        "kanban": {
          "column": "Status",
          "stages": [
            "To Do",
            "In Progress",
            "Done"
          ],
          "title": "Title",
          "subtitle": "Assignee",
          "meta": [
            "Due_Date",
            "Order_ID"
          ],
          "badge": "Priority",
          "avatar": "Assignee",
          "move": {
            "direct": "patch"
          }
        },
        "columns": [
          {
            "key": "Task_ID",
            "type": "id"
          },
          {
            "key": "Title",
            "type": "text",
            "sub": "Description",
            "grow": true
          },
          {
            "key": "Assignee",
            "type": "owner"
          },
          {
            "key": "Priority",
            "type": "tag"
          },
          {
            "key": "Due_Date",
            "header": "Due",
            "type": "due"
          },
          {
            "key": "Order_ID",
            "header": "Order",
            "type": "text"
          },
          {
            "key": "Status",
            "type": "badge"
          }
        ],
        "search": [
          "Title",
          "Description",
          "Assignee",
          "Order_ID"
        ],
        "filters": [
          "Assignee",
          "Priority"
        ],
        "actions": {
          "header": [
            "new_task"
          ],
          "row": [
            "edit_task"
          ]
        },
        "empty": {
          "title": "No tasks",
          "reason": "Add a task for the kitchen or delivery team.",
          "action": "new_task"
        },
        "id": "tasks-table"
      }
    ],
    "modals": [
      {
        "id": "new_task",
        "kind": "create",
        "title": "New task",
        "direct": "insert",
        "covers": [
          "R15"
        ],
        "primary": true,
        "submit": "Add task",
        "success": "Task added",
        "fields": [
          {
            "key": "Title",
            "label": "Title",
            "type": "text",
            "required": true,
            "placeholder": "e.g. Confirm chicken stock for dinner service"
          },
          {
            "key": "Description",
            "label": "Description",
            "type": "textarea",
            "rows": 3
          },
          {
            "key": "Assignee",
            "label": "Assignee",
            "type": "select",
            "options_from": "team.Name",
            "required": true
          },
          {
            "key": "Priority",
            "label": "Priority",
            "type": "select",
            "options": [
              "Low",
              "Medium",
              "High"
            ],
            "default": "Medium",
            "required": true
          },
          {
            "key": "Due_Date",
            "label": "Due date",
            "type": "date"
          },
          {
            "key": "Order_ID",
            "label": "Linked order (optional)",
            "type": "select",
            "options_from": "orders.Order_ID"
          },
          {
            "key": "Status",
            "label": "Status",
            "type": "select",
            "options": [
              "To Do",
              "In Progress",
              "Done"
            ],
            "default": "To Do",
            "required": true
          }
        ]
      },
      {
        "id": "edit_task",
        "kind": "edit",
        "title": "Edit task",
        "direct": "patch",
        "covers": [
          "R15"
        ],
        "summary": [
          "Title"
        ],
        "fields": [
          {
            "key": "Assignee",
            "label": "Assignee",
            "type": "select",
            "options_from": "team.Name"
          },
          {
            "key": "Priority",
            "label": "Priority",
            "type": "select",
            "options": [
              "Low",
              "Medium",
              "High"
            ]
          },
          {
            "key": "Due_Date",
            "label": "Due date",
            "type": "date"
          },
          {
            "key": "Status",
            "label": "Status",
            "type": "select",
            "options": [
              "To Do",
              "In Progress",
              "Done"
            ]
          }
        ]
      }
    ],
    "portal": "admin"
  },
  {
    "id": "team",
    "group": "Team",
    "route": "/team",
    "label": "Team & alerts",
    "icon": "UserCog",
    "desc": "Who works the outlet and who gets order alerts on WhatsApp",
    "entity": "team",
    "covers": [
      "R16"
    ],
    "blocks": [
      {
        "type": "table",
        "columns": [
          {
            "key": "Name",
            "type": "text",
            "sub": "Member_ID"
          },
          {
            "key": "Role",
            "type": "tag"
          },
          {
            "key": "WhatsApp",
            "type": "text"
          },
          {
            "key": "Order_Alerts",
            "header": "Order alerts",
            "type": "badge"
          },
          {
            "key": "Active",
            "type": "badge"
          }
        ],
        "search": [
          "Name",
          "WhatsApp"
        ],
        "filters": [
          "Role"
        ],
        "actions": {
          "header": [
            "add_member"
          ],
          "row": [
            "edit_member"
          ]
        },
        "id": "team-table"
      }
    ],
    "modals": [
      {
        "id": "add_member",
        "kind": "create",
        "title": "Add team member",
        "direct": "insert",
        "covers": [
          "R16"
        ],
        "primary": true,
        "submit": "Add",
        "success": "Team member added",
        "fields": [
          {
            "key": "Name",
            "label": "Name",
            "type": "text",
            "required": true
          },
          {
            "key": "Role",
            "label": "Role",
            "type": "select",
            "options": [
              "Owner",
              "Kitchen",
              "Delivery",
              "Manager"
            ],
            "required": true
          },
          {
            "key": "WhatsApp",
            "label": "WhatsApp number",
            "type": "text",
            "required": true,
            "placeholder": "91XXXXXXXXXX"
          },
          {
            "key": "Order_Alerts",
            "label": "Gets new-order alerts",
            "type": "select",
            "options": [
              "Yes",
              "No"
            ],
            "default": "No",
            "required": true
          },
          {
            "key": "Active",
            "label": "Active",
            "type": "select",
            "options": [
              "Yes",
              "No"
            ],
            "default": "Yes",
            "required": true
          }
        ]
      },
      {
        "id": "edit_member",
        "kind": "edit",
        "title": "Edit team member",
        "direct": "patch",
        "covers": [
          "R16"
        ],
        "summary": [
          "Name"
        ],
        "fields": [
          {
            "key": "Role",
            "label": "Role",
            "type": "select",
            "options": [
              "Owner",
              "Kitchen",
              "Delivery",
              "Manager"
            ]
          },
          {
            "key": "WhatsApp",
            "label": "WhatsApp number",
            "type": "text"
          },
          {
            "key": "Order_Alerts",
            "label": "Gets new-order alerts",
            "type": "select",
            "options": [
              "Yes",
              "No"
            ]
          },
          {
            "key": "Active",
            "label": "Active",
            "type": "select",
            "options": [
              "Yes",
              "No"
            ]
          }
        ]
      }
    ],
    "portal": "admin"
  },
  {
    "id": "telegram",
    "group": "Team",
    "route": "/telegram",
    "label": "Telegram chats",
    "icon": "MessageCircle",
    "desc": "Every customer conversation with the Telegram bot — current step, customer and last order",
    "entity": "telegram_sessions",
    "covers": [
      "R19"
    ],
    "read_only": "Telegram chats are written by the TELEGRAM_ORDER flow as customers talk to the bot; nobody edits a conversation.",
    "blocks": [
      {
        "type": "table",
        "segments": {
          "column": "Step"
        },
        "columns": [
          {
            "key": "Customer_Name",
            "header": "Customer",
            "type": "text",
            "sub": "Customer_Phone"
          },
          {
            "key": "Telegram_Name",
            "header": "Telegram name",
            "type": "text"
          },
          {
            "key": "Step",
            "type": "badge"
          },
          {
            "key": "Order_ID",
            "header": "Last order",
            "type": "text"
          },
          {
            "key": "Updated_At",
            "header": "Updated",
            "type": "date",
            "time": true
          }
        ],
        "search": [
          "Customer_Name",
          "Customer_Phone",
          "Telegram_Name",
          "Chat_ID",
          "Order_ID"
        ],
        "drawer": {
          "title_column": "Customer_Name",
          "sections": [
            {
              "type": "fields",
              "columns": [
                "Chat_ID",
                "Telegram_Name",
                "Step",
                "Customer_Phone",
                "Delivery_Address",
                "Order_ID",
                "Updated_At"
              ],
              "hide_empty": true
            },
            {
              "type": "callout",
              "column": "Cart",
              "title": "Cart",
              "tone": "neutral"
            }
          ]
        },
        "empty": {
          "title": "No Telegram chats yet",
          "reason": "A chat appears here as soon as a customer messages the restaurant's Telegram bot."
        },
        "id": "telegram-table"
      }
    ],
    "portal": "admin"
  },
  {
    "id": "activity",
    "group": "Team",
    "route": "/activity",
    "label": "Activity",
    "icon": "Activity",
    "desc": "Every automation event and failure, newest first",
    "entity": "activity",
    "covers": [
      "R17"
    ],
    "read_only": "Activity rows are written by the order, call and delivery flows; they are a log, not a to-do list.",
    "blocks": [
      {
        "type": "table",
        "segments": {
          "column": "Level"
        },
        "columns": [
          {
            "key": "At",
            "type": "date",
            "time": true
          },
          {
            "key": "Event",
            "type": "text",
            "sub": "Detail",
            "grow": true
          },
          {
            "key": "Order_ID",
            "header": "Order",
            "type": "text"
          },
          {
            "key": "Source",
            "type": "tag"
          },
          {
            "key": "Level",
            "type": "badge"
          }
        ],
        "search": [
          "Event",
          "Detail",
          "Order_ID"
        ],
        "filters": [
          "Source"
        ],
        "id": "activity-table"
      }
    ],
    "portal": "admin"
  },
  {
    "id": "settings",
    "kind": "settings",
    "route": "/settings",
    "label": "Settings",
    "icon": "Settings",
    "desc": "Profile and password",
    "portal": "admin"
  },
  {
    "id": "users",
    "kind": "users",
    "route": "/users",
    "label": "Users & roles",
    "icon": "Users",
    "group": "Setup",
    "desc": "Everyone who can sign in, and what each role may open",
    "subtitle": "Add people, reset passwords, change roles",
    "portal": "admin",
    "kernel": true
  }
];
