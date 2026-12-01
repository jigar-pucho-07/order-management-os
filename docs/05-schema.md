# 05 — Data schema · Pucho Order OS
PostgreSQL, one table per entity (`app/db/schema.sql`, idempotent — apply, then apply again). Column names are the declared names in lower case; the kernel reads every value as a string. The app writes through its DAL; a flow writes through `/api/data/<entity>` with `INBOUND_TOKEN`; Studio reads with `studio_reader` (SELECT on these tables only).

## orders
| column | type |
|---|---|
| Order_ID | text |
| Placed_At | timestamptz |
| Channel | text |
| Channel_Order_Ref | text |
| Customer_Name | text |
| Customer_Phone | text |
| Items_Summary | text |
| Total_INR | numeric |
| Delivery_Address | text |
| Status | text |
| Confirmed_At | timestamptz |
| Delivered_At | timestamptz |
| Delivered_By | text |
| Review_Sent | text |
| Cancel_Reason | text |
| Notes | text |
| Telegram_Chat_ID | text |

id: Order_ID (ORD-…) · status: Status ['New', 'Calling', 'Confirmed - Preparing', 'Ready', 'Delivered', 'Cancelled - Not Confirmed']

## calls
| column | type |
|---|---|
| Call_ID | text |
| Requested_At | timestamptz |
| Order_ID | text |
| Customer_Name | text |
| Customer_Phone | text |
| Language | text |
| Outcome | text |
| Completed_At | timestamptz |
| Duration_Sec | numeric |
| Transcript | text |

id: Call_ID (CALL-…) · status: Outcome ['Requested', 'Confirmed', 'Not Confirmed', 'Failed']

## activity
| column | type |
|---|---|
| Activity_ID | text |
| At | timestamptz |
| Order_ID | text |
| Event | text |
| Detail | text |
| Source | text |
| Level | text |

id: Activity_ID (ACT-…) · status: Level ['Info', 'Warning', 'Error']

## tasks
| column | type |
|---|---|
| Task_ID | text |
| Created_At | timestamptz |
| Title | text |
| Description | text |
| Assignee | text |
| Priority | text |
| Due_Date | date |
| Order_ID | text |
| Status | text |

id: Task_ID (TSK-…) · status: Status ['To Do', 'In Progress', 'Done']

## team
| column | type |
|---|---|
| Member_ID | text |
| Name | text |
| Role | text |
| WhatsApp | text |
| Order_Alerts | text |
| Active | text |

id: Member_ID (TM-…) · status: Active ['Yes', 'No']

## menu_items
| column | type |
|---|---|
| Item_ID | text |
| Name | text |
| Category | text |
| Price_INR | numeric |
| Available | text |
| Sort_Order | numeric |

id: Item_ID (ITEM-…) · status: Available ['Yes', 'No']

## telegram_sessions
| column | type |
|---|---|
| Session_ID | text |
| Chat_ID | text |
| Telegram_Name | text |
| Step | text |
| Customer_Name | text |
| Customer_Phone | text |
| Delivery_Address | text |
| Cart | text |
| Updated_At | timestamptz |
| Order_ID | text |

id: Session_ID (TGS-…) · status: Step ['name', 'phone', 'items', 'address', 'confirm', 'done']

## audit_log
| column | type |
|---|---|
| Audit_ID | text |
| At | timestamptz |
| Who | text |
| Flow | text |
| Action | text |
| Entity | text |
| Record_ID | text |
| Summary | text |

id: Audit_ID (AUD-…) · status: — 
