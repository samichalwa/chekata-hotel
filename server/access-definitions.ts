/**
 * What each permission code allows, and where it is used, in plain words. Shown on Permission codes and
 * in the two Excel downloads. A description typed in the app takes the place of the one here.
 * script/check-codes.ts stops a build when a code has no definition, or when a page has moved in the menu.
 */
export const DEFINITIONS = new Map(`
ACC001|Opens the list of room bookings, with payments and guest ID documents. View only.
ACC002|Makes a room booking, changes it and adds guest ID documents. Can also change a room's status and ask housekeeping for a clean.
ACC003|Records money received for a room booking. The receipt goes to the guest.
ACC004|Checks a guest in. The room must be ready and a guest ID saved. Also undoes a check-out.
ACC005|Checks a guest out and sends the room to Housekeeping. Refused while money is owed.
ACC006|Cancels a room booking, marks a guest as a no-show, or deletes a booking.
ACC007|Issues a credit note for a room booking, for example to refund a cancelled stay.
ACC008|Asks to confirm a room booking that has no payment. The booking is confirmed only after someone approves the request.
ACC009|Asks to check in a guest who has no ID. The guest is checked in only after someone approves the request.
ACC010|Opens the list of rooms with their type and status. View only.
ACC011|Adds a room and changes its name, type, status and notes. Doesn't change room prices; those need SYS026.
ACC012|Deletes a room.
ACC013|Asks to check out a guest who still owes money. The guest is checked out only after someone approves; the balance stays owed.
ACC014|Opens the group bookings and their room lists. View only.
ACC015|Makes a group booking, changes it, adds rooms, halls or extras, enters guest names and sends the group invoice.
ACC016|Records one payment for the whole group, or uses money left from cancelled rooms. Can also send the group invoice.
ACC017|Cancels a whole group or one of its extras, and issues the credit note for an extra.
ACC018|Opens the guest records: contacts, visits, total spent and money owed. View only.
ACC019|Adds a guest and changes the name, email, phone numbers, notes and consent to offers.
ACC020|Joins two records of the same guest into one.
ACC021|Opens the cancellation and no-show refund rules. View only.
ACC022|Switches the cancellation rules on or off and changes the refund percentages for rooms and for halls and events.
ACC023|Refunds a different amount from the cancellation rule when a room booking is cancelled. A reason is needed.
ACC024|Opens the companies that pay later: credit limits, amounts owed and statements. View only.
ACC025|Adds, changes or deletes a company account, including its credit limit and payment terms.
ACC026|Charges a booking, group or restaurant bill to a company, moves it to another company or takes it off the account.
ACC027|Records money received from a company for its account.
ACC028|Sends a company its statement.
ACC029|Opens the links to sites such as Booking.com and Airbnb and the dates booked there. Can also ask the app to check the sites now.
ACC030|Connects or disconnects a room and a booking site, and sets how often the sites are checked.
ACC031|Adds the guest's details to dates booked on another site, marks two bookings as the same guest, or marks dates as not a booking.
ACC032|Opens the online check-in list, showing what guests have sent. View only.
ACC033|Sends a guest the check-in link, accepts the details sent, or asks the guest to correct them.
ACC034|Switches online check-in on or off and sets how many days before arrival the link is sent.
AST001|Opens the hotel's assets, their value and depreciation. View only.
AST002|Registers an asset or changes its details.
AST003|Runs depreciation, which posts it to the accounts.
AST004|Records an asset as sold or written off, or undoes it.
AST005|Deletes an asset or an asset category.
CSH001|Opens the person's own cashier shift.
CSH002|Opens a shift with its starting cash, counts and closes it, and gives the reason for a difference.
CSH003|Opens every cashier's shifts, differences and cash taken with no shift open. View only.
CSH004|Accepts a cash difference on a shift, or asks the cashier to count again.
CSH005|Opens the list of tills and the shift settings. View only.
CSH006|Adds, changes or deletes a till, and sets the difference that needs no reason and the account for shortages and excess.
DEF001|Opens the list of user access codes, such as ACCOM. View only.
DEF002|Changes the name and description of a user access code. The code itself stays the same.
DEF003|Opens the list of permission codes, such as ACC011. View only.
DEF004|Changes the name and description of a permission code. The code itself stays the same.
DEF005|Opens the list of code prefixes, such as ACC and FIN. View only.
DEF006|Changes the name and description of a prefix.
DEF007|Opens every dropdown list used in the app. View only.
DEF008|Adds, changes or deletes any dropdown list and its entries.
DEF009|Opens the restaurant and bar tables. Can also show the QR code guests use to pay.
DEF010|Adds, changes or deletes a table.
DEF011|Opens the list of menu items. View only.
DEF012|Adds, changes or deletes dishes, the same as FNB014. The changes are made on the Menu screen, not on this list.
DEF013|Opens the list of stock item categories. View only.
DEF014|Adds, changes or deletes a stock item category.
DEF015|Opens the list of units, such as kg or piece. View only.
DEF016|Adds, changes or deletes a unit of measure.
DEF017|Opens the list of store types. View only.
DEF018|Adds, changes or deletes a store type.
DEF019|Opens the list of supplier categories and their accounts. View only.
DEF020|Adds, changes or deletes a supplier category and the accounts it uses.
DEF021|Opens the list of cost centres and their expense accounts. View only.
DEF022|Adds, changes or deletes a cost centre and its expense accounts.
DEF023|Opens the list of income streams and their income accounts. View only.
DEF024|Adds, changes or deletes an income stream and its income account.
DEF025|Opens the tax rates. View only.
DEF026|Adds, changes or deletes a tax rate.
DEF027|Opens the leave types. View only.
DEF028|Adds, changes or deletes a leave type: days a year, how they build up and who may take it.
DEF029|Opens the attendance statuses, such as present or absent. View only.
DEF030|Adds, changes or deletes an attendance status.
DEF031|Opens the shift codes used in attendance. View only.
DEF032|Adds, changes or deletes a shift code.
DEF033|Opens the leave types used in attendance. View only.
DEF034|Adds, changes or deletes a leave type used in attendance.
DEF035|Opens the asset categories. View only.
DEF036|Adds or changes an asset category: useful life, depreciation method and accounts. Deleting one needs AST005.
EVT001|Opens the event and conference bookings and the list of facilities. View only.
EVT002|Makes or changes an event booking.
EVT003|Records money received for an event booking.
EVT004|Cancels an event booking, marks it as a no-show, or deletes it.
EVT005|Issues a credit note for an event booking.
EVT006|Asks to confirm an event that has no payment. The event is confirmed only after someone approves the request.
EVT007|Adds, changes or deletes a hall or facility: name, capacity and notes. Doesn't change prices; those need SYS026.
EVT008|Opens the movie shows, seat plan and seat bookings. View only.
EVT009|Sells movie seats to a guest.
EVT010|Changes, moves, cancels or deletes a movie seat booking, and records its payment.
EVT011|Issues a credit note for a movie booking.
EVT012|Adds, changes or deletes a movie show. A new show takes the standard ticket price set on Rates, which needs SYS026 to change.
EVT013|Opens the event work sheets and their PDFs. View only.
EVT014|Fills in what an event needs (layout, equipment, meals, who does what) and sends the sheet to the teams.
EVT015|Refunds a different amount from the cancellation rule when an event is cancelled. A reason is needed.
EVT016|Opens the ticket check screen and the list of scanned tickets. View only.
EVT017|Scans or types a movie ticket to let the guest in, and sends the guest's snacks to the kitchen.
EVT018|Opens the movie room setup. View only.
EVT019|Changes the seat plan, seat areas and their extra price, ticket types and reductions, snacks, door times and ticket printing.
FIN001|Opens the chart of accounts and each account's entries, and downloads it. View only.
FIN002|Adds or changes a general ledger account.
FIN003|Deletes a general ledger account.
FIN004|Opens the accounting periods. View only.
FIN005|Adds, changes, opens, closes or deletes an accounting period. Nothing can be posted into a closed period.
FIN006|Opens the bank, M-Pesa and cash accounts and their statement matching. View only.
FIN007|Adds, changes or deletes a bank, M-Pesa or cash account.
FIN008|Uploads a bank statement, matches its lines, records missing items such as charges, and marks the month complete or reopens it.
FIN009|Opens the budgets and compares them with actual amounts. View only.
FIN010|Enters, changes or deletes the monthly income budget for each income stream.
FIN011|Opens the customer receipts waiting to go into the accounts. View only.
FIN012|Posts receipts to the bank, M-Pesa or cash account the money went into.
FIN013|Opens supplier bills, supplier credit notes, amounts owed and supplier statements. View only.
FIN014|Records or changes a supplier bill and submits it for approval.
FIN015|Reviews, approves or rejects a supplier bill.
FIN016|Cancels a supplier bill.
FIN017|Records or refuses a supplier's credit note, uses it on a bill, records it as refunded, or undoes its use.
FIN018|Opens and prints the payment vouchers. View only.
FIN019|Makes or changes a payment voucher and submits it for approval.
FIN020|Reviews, approves or rejects a payment voucher.
FIN021|Posts an approved payment voucher once it is paid. This puts the payment in the accounts.
FIN022|Cancels a payment voucher.
FIN023|Opens the journal entries. View only.
FIN024|Posts a manual journal entry. Debits must equal credits.
FIN025|Cancels a journal entry. A reason is needed.
FIN026|Opens all customer invoices with amounts paid and owed, and downloads them. View only.
FIN027|Opens the log of receipts and documents sent to customers, with their PDFs. View only.
FIN028|Sends a receipt or document to the customer again.
FIN029|Opens the expenses. View only.
FIN030|Records or changes an expense.
FIN031|Deletes an expense.
FIN032|Opens the financial reports, including Profit & Loss, Balance Sheet, Trial Balance and General Ledger, and downloads them.
FIN033|Makes, changes or deletes a custom financial report.
FIN034|Makes, changes or deletes a budget, uploads the budget file, and sets which accounts each budget line is compared with.
FIN035|Approves a budget.
FIN036|Opens the cash forecast, month by month, from the approved budget. View only.
FIN037|Adds, changes or deletes expected money in or out, and marks it as already paid.
FIN038|Changes the cash forecast setup, the minimum cash and the accounts counted as cash.
FNB001|Opens restaurant and bar orders, customers and bills. Can also show the QR code guests use to pay.
FNB002|Opens a customer's bill, adds or changes orders, prints or sends the bill, sends a payment link and closes the bill.
FNB003|Records a payment on a restaurant or bar bill, or uses a guest's deposit to pay it.
FNB004|Posts a restaurant or bar bill to a staying guest's room.
FNB005|Deletes a whole order or one line of it.
FNB006|Issues a credit note for a restaurant or bar order.
FNB007|Opens the waiter's order pad: customers, tables and dishes. View only.
FNB008|Opens a customer on the order pad and sends the order to the kitchen.
FNB009|Opens the kitchen screen with the orders to prepare. View only.
FNB010|Moves a kitchen order along: start preparing, mark ready, served, or undo.
FNB011|Opens the table reservations. View only.
FNB012|Confirms, changes or cancels a table reservation.
FNB013|Opens the menu with dishes, prices and choices. View only.
FNB014|Adds, changes or deletes a dish, including its price and whether it is on the menu. The price changes at once.
FNB015|Opens the recipes and what each dish costs to make. View only.
FNB016|Adds, changes or deletes a recipe, and chooses the stores and cost account used when dishes are sold.
FNB017|Opens the kitchen and bar waste records. View only.
FNB018|Records wasted stock or dishes. It leaves stock only after approval.
FNB019|Chooses the account that carries the cost of waste.
FNB020|Opens the waste report by item, reason and person. View only.
FNB021|Opens the orders guests send by scanning a table QR code. View only.
FNB022|Accepts an order sent from a table, or refuses it with a reason.
FNB023|Switches orders from tables on or off, and sets the staff reminder time and how many orders a table can have waiting.
GEN001|Opens the Dashboard: this month's revenue, costs and net profit, room occupancy, upcoming bookings, monthly salaries and revenue by source. View only.
GEN002|Opens the list of requests waiting for a decision. It shows only what the person can decide; deciding also needs the approve permission for that type of request.
GEN003|Opens one list of all bookings, with arrivals and departures. View only.
GEN004|Opens online bookings and payments: payments to verify, deposits held and history. View only.
GEN005|Confirms that an online payment arrived, or rejects it and releases the booking. Also records the refund of a deposit held for a guest.
GEN006|Opens the daily close report, for today or an earlier date: sales, cash and bank, and for today also approvals, money owed and alerts. View only.
HRM001|Opens the staff records. View only.
HRM002|Adds or changes a staff record, including pay, bank details, documents and leaving date.
HRM003|Deletes a staff record.
HRM004|Opens the attendance records. View only.
HRM005|Enters attendance by day, uploads it from the template, or deletes it.
HRM006|Opens the leave requests and days left. View only.
HRM007|Makes or cancels a leave request.
HRM008|Reviews, approves or rejects a leave request. Approved leave comes off the balance.
HRM009|Opens each person's leave balance. View only.
HRM010|Changes a person's leave balance.
HRM011|Opens the requests for casual workers. View only.
HRM012|Makes, changes, submits or cancels a request for casual workers.
HRM013|Reviews, approves or rejects a request for casual workers.
HRM014|Opens the pay runs, payslips, bank advice and statutory rates. View only.
HRM015|Makes a pay run, cancels it before approval, or reverses it after approval.
HRM016|Reviews and approves a pay run. Approval posts the salaries to the accounts and emails the payslips.
HRM017|Changes the PAYE bands, personal relief and other statutory rates.
HRM018|Records that the salaries were paid, or undoes that record.
HRM019|Opens the salary advances. View only.
HRM020|Asks for a salary advance for a staff member and sends it for approval.
HRM021|Records an approved advance as paid out, records money paid back, or undoes the payment.
HRM022|Opens the duty roster for all departments. View only.
HRM023|Fills in the roster, copies a week, sets shift times and publishes the week to staff.
HRM024|Opens the person's own shifts. View only.
HSH001|Opens past shop sales and their receipts. View only.
HSH002|Voids a completed shop sale. A reason is needed.
HSH003|Opens the shop till with its items and prices.
HSH004|Completes a sale at the till by cash, M-Pesa or other method, or charges it to a guest's room.
HSH005|Opens the orders placed on the online shop. View only.
HSH006|Moves an online order along (preparing, ready, collected or delivered) and corrects its quantities.
HSH007|Confirms that payment for an online order arrived, rejects it, or takes payment when the order is collected.
HSH008|Cancels an online order. A reason is needed.
HSH009|Opens the items and services the shop sells. View only.
HSH010|Adds or changes a shop item or service, including its price, picture and description. The price changes at once.
HSH011|Opens the shop's stock levels and low stock. View only.
HSH012|Creates a purchase request to restock the shop.
HSH013|Opens the shop setup. View only.
HSH014|Changes the shop's stock and Finance settings, online shop, opening hours, room charges and receipts, and posts missed stock costs again.
HSH015|Opens the shop reports and downloads them.
HSK001|Opens the list of rooms to clean and their progress. View only.
HSK002|Asks for a clean, starts it, fills in the checklist and finishes it, or records that the guest declined.
HSK003|Opens past cleaning records. View only.
HSK004|Opens the laundry sent out and returned. View only.
HSK005|Records laundry sent out, marks what came back, or removes a laundry record.
HSK006|Opens the list of items guests left behind. View only.
HSK007|Records a found item and closes it when it is returned or dealt with.
HSK008|Assigns a cleaner, passes a cleaned room so it can be sold, sends it back, or cancels a cleaning job.
HSK009|Opens the cleaning report: rooms cleaned, average time, rooms sent back and cost of items issued. View only.
HSK010|Opens the housekeeping setup. View only.
HSK011|Changes the cleaning checklist, daily clean time, linen change days, and the store and expense account for supplies.
INS001|Opens the inspection form.
INS002|Submits a completed inspection.
INS003|Opens past inspections. View only.
INS004|Removes an inspection entered by mistake.
INS005|Opens the list of faults found at inspections. View only.
INS006|Marks an inspection issue as fixed and notes what was done.
INS007|Opens the inspection reports and downloads them.
INV001|Opens the quantity of each item in each store. View only.
INV002|Opens the list of stock items and their details. View only.
INV003|Adds or changes a stock item: code, name, unit, cost and accounts.
INV004|Opens the list of stores and their storekeepers. View only.
INV005|Adds or changes a store.
INV006|Opens the record of every stock movement. View only.
INV007|Opens the count sheets and downloads or prints them.
INV008|Opens the stock adjustments. View only.
INV009|Enters a correction to stock with a reason and sends it for approval. Stock changes only after approval.
INV010|Deletes a stock item.
INV011|Deletes a store.
LOG001|Opens the shift handovers of the last 60 days and those waiting to be taken over. View only.
LOG002|Writes a handover, takes over a shift, takes back a handover and marks its points as done.
LOG003|Sets after how many minutes an alert goes out when nobody has taken over.
LOG004|Opens the incident book. View only.
LOG005|Records an incident with people involved and photos, and adds notes to it.
LOG006|Closes or reopens an incident, and adds notes to it.
MNT001|Opens the maintenance job cards. View only.
MNT002|Reports a fault, which opens a job card.
MNT003|Updates a job card's details and progress.
MNT004|Closes a finished job card.
MNT005|Deletes a job card.
MNT006|Opens the regular maintenance plans, such as generator servicing. View only.
MNT007|Adds, changes or deletes a maintenance plan.
MNT008|Opens the permits and licences with their expiry dates. View only.
MNT009|Adds, changes or deletes a permit or licence.
MTR001|Opens the meter reader's screen for water and electricity. Can also read a meter from a photo or check a payment message, without saving.
MTR002|Saves water meter readings. The app bills them automatically after the waiting time.
MTR003|Saves electricity meter readings. The app bills them automatically after the waiting time.
MTR004|Sends the office a customer's water payment message. The office must confirm it before it counts.
PUR001|Opens the purchase requisitions, their lines and supplier prices. View only.
PUR002|Makes, changes and submits a purchase requisition.
PUR003|Reviews, approves or rejects a purchase requisition. Approval makes the purchase order.
PUR004|Cancels a purchase requisition.
PUR005|Opens and prints the purchase orders. View only.
PUR006|Submits a purchase order for approval and changes its expected delivery date.
PUR007|Reviews, approves or rejects a purchase order.
PUR008|Cancels a purchase order.
PUR009|Opens goods received, orders awaiting delivery and returns to suppliers. View only.
PUR010|Records goods that arrived on an approved order. This increases stock.
PUR011|Records goods returned to a supplier, or cancels a return.
PUR012|Reverses a goods receipt entered by mistake.
PUR013|Opens the suppliers and their details. View only.
PUR014|Adds or changes a supplier. New bank details wait for approval.
PUR015|Deletes a supplier.
PUR016|Enters, changes or removes suppliers' prices on a requisition so they can be compared.
PUR017|Sets how many suppliers' prices must be compared, and from what order value.
QUO001|Opens the quotations and their PDFs. View only.
QUO002|Writes, changes, deletes and sends a quotation, and marks it as declined.
QUO003|Marks a quotation as accepted, which makes the booking at the quoted prices. Can also mark it as declined.
QUO004|Opens the quotation setup. View only.
QUO005|Changes how many days a quotation stays valid and its standard terms.
REQ001|Opens requests for items from the store. View only.
REQ002|Makes, changes and submits a request for items from the store.
REQ003|Reviews, approves or rejects a store request, and sets when borrowed items must be returned.
REQ004|Issues the items on an approved store request.
REQ005|Records that borrowed items were returned.
REQ006|Cancels a store request.
REQ007|Opens and prints the picking slips. View only.
REQ008|Posts a picking slip with the quantity given. Stock goes down when it is posted.
REQ009|Reverses a posted picking slip and puts the stock back.
REV001|Opens the reviews guests have posted. View only.
REV002|Opens the page for downloading guest reviews.
REV003|Opens the review alert settings. View only.
REV004|Switches review alerts on or off and sets who also gets an SMS.
RPT001|Opens the summary report of the hotel's income and costs. View and download.
RPT002|Opens the report on room bookings. View and download.
RPT003|Opens the report on conferences, events and movies. View and download.
RPT004|Opens the report on bar and restaurant sales. View and download.
RPT005|Opens the report on staff and payroll cost. View and download.
RPT006|Opens the report on expenses. View and download.
RPT007|Opens the report on maintenance jobs. View and download.
RPT008|Opens the report comparing budget with actual. View and download.
RPT009|Opens the report on assets. View and download.
SYS001|Opens the list of people who can sign in, and the sign-in security settings. View only.
SYS002|Adds a user or changes their details, password, stores and whether they are active. Giving a role also needs SYS009.
SYS003|Deletes a user.
SYS004|Opens the list of roles. View only.
SYS005|Adds, changes or deletes a role. Changing what a role allows also needs SYS007.
SYS006|No longer used. Permission codes are typed on Roles and User access.
SYS007|Changes which permissions each role has.
SYS008|Opens each person's roles and permissions. View only.
SYS009|Gives a person roles, or gives or blocks single permissions for that person. Nobody can change their own access.
SYS010|Opens the log of access changes and refused attempts. View only.
SYS011|Opens the approval rules. View only.
SYS012|Adds, changes or deletes an approval rule: document type, amounts, reviewer and final approver.
SYS013|Opens the results of the integrity checks. View only.
SYS014|Runs one integrity check or all of them.
SYS015|Opens the log of SMS and emails the app sent. View only.
SYS016|Opens the automatic messages, reminders and alerts and their activity. View only.
SYS017|Switches automatic messages, reminders and alerts on or off and changes their settings.
SYS018|Shows the information behind the bill and meter settings. It has no page of its own.
SYS019|Changes the VAT rate and price tolerance for supplier bills, the automatic billing settings for meters, and the accounts for water deposits.
SYS020|Sends the daily close report now to the people on its list.
SYS021|Opens the page about the Test and Live systems. View only.
SYS022|Copies Live to Test. This replaces everything in Test.
SYS023|Opens the differences the integrity checks moved to account 2990 Integrity Suspense. View only.
SYS024|Corrects an item in Integrity Suspense or reverses it.
SYS025|Opens all prices for rooms, halls, movies and booking extras. View only.
SYS026|Changes the prices of rooms, halls, movie tickets and booking extras, including room prices by date. The new prices start only after approval.
SYS027|Opens the company's legal and invoice details. View only.
SYS028|Changes the company's registration, KRA PIN, VAT number, bank details and what shows on invoices.
SYS029|Opens the hotel's contact details and alert addresses. View only.
SYS030|Changes the hotel's name, address, phone and email, and who gets office alert emails.
SYS031|Opens the SMS provider settings. View only; the saved key is never shown.
SYS032|Changes the SMS provider, user name, key and sender name, and sends a test SMS.
SYS033|Opens the Wi-Fi hotspot settings. View only.
SYS034|Adds, changes and switches off Wi-Fi packages, and changes the Wi-Fi network name, price per MB, voucher days, and time and device limits. Price changes wait for approval.
SYS035|Opens the hotel stamp, logo and signatures used on documents. View only.
SYS036|Changes the hotel stamp, the logo on documents and people's signatures.
SYS037|Opens the online booking settings. View only.
SYS038|Switches online booking for rooms, movies and tables on or off, and changes its limits, times, deposits and M-Pesa number.
SYS039|Opens the daily report settings. View only.
SYS040|Changes when the daily report is sent and who gets it, and sends it now.
SYS041|Opens the settings that send receipts to Finance. View only.
SYS042|Chooses which receipts post to Finance automatically and the accounts they go to.
SYS043|Changes how many wrong passwords are allowed and how long the person is then locked out.
SYS044|Opens the email provider settings. View only; the saved key is never shown.
SYS045|Changes the email provider, key and sender name and address, and sends a test email.
SYS046|Opens the setting for invoice and receipt emails to customers. View only.
SYS047|Switches invoice and receipt emails to customers on or off.
SYS048|Opens the setting for confirmation SMS to customers. View only.
SYS049|Switches confirmation SMS to customers on or off.
TEN001|Opens the tenants summary: what each tenant pays, has paid and still owes. View only.
TEN002|Opens the list of tenants. View only.
TEN003|Adds, changes or deletes a tenant. A tenant with leases can't be deleted.
TEN004|Opens the list of shop units. View only.
TEN005|Adds, changes or deletes a shop unit. A shop with leases can't be deleted.
TEN006|Opens the leases. View only.
TEN007|Adds or changes a lease: shop, tenant, rent, electricity rate, dates, due day and accounts. A new electricity rate waits for approval.
TEN008|Ends a lease, so no new rent invoices are raised for it.
TEN009|Opens the rent and electricity invoices and their payments. View only.
TEN010|Raises rent invoices, and sends an invoice to the tenant again.
TEN011|Records a payment on a tenant's invoice.
TEN012|Cancels a tenant's invoice, or reverses a payment recorded on it.
TEN013|Opens the payments tenants reported and those received. View only.
TEN014|Confirms or queries a payment a tenant reported, or records money that arrived without being reported.
TEN015|Opens the shop deposits held for tenants. View only.
TEN016|Opens the tenants' electricity readings. Can also read a meter from a photo, without saving it.
TEN017|Saves or deletes a tenant's electricity reading.
TEN018|Raises the electricity invoice from a saved reading.
TEN019|Opens the link between the hotel app and SHPMS. View only.
TEN020|Changes the SHPMS address, shared key and accounts, switches the link on or off, tests it and fetches updates.
VEH001|Opens the vehicles and each vehicle's record. View only.
VEH002|Adds or changes vehicles and drivers, records odometer readings, and changes the vehicle alert settings.
VEH004|Opens the vehicle trips. View only.
VEH005|Books, starts, ends or cancels a trip and records the odometer.
VEH006|Opens the shuttle runs and seats. View only.
VEH007|Books or cancels shuttle seats, and starts and ends a shuttle run.
VEH008|Adds or changes the shuttle times.
VEH009|Opens the vehicles' fuel and other costs. View only.
VEH010|Records fuel and other vehicle costs, with the odometer, and links a cost to a payment voucher.
VEH011|Opens the accident and damage records. View only.
VEH012|Records an accident or damage, or changes the record.
VEH013|Opens the vehicle report. View only.
WAT001|Opens the water sales history. View only.
WAT002|Records a water sale by bucket or meter reading.
WAT003|Cancels a water sale.
WAT004|Issues a credit note for a water sale.
WAT005|Opens metered water: readings, bills, penalties, customers, statements and tariffs. Can also read a meter from a photo or check a payment message, without saving.
WAT006|Adds, changes or deletes a metered water customer.
WAT007|Raises water bills, sends a bill again and sends payment reminders.
WAT008|Cancels a water bill or waives a penalty.
WAT009|Records a water payment or deposit, posts a pasted payment message, and confirms or rejects payments the meter reader reported.
WAT010|Reverses a water payment, cancels a deposit, or closes a customer's account.
WAT011|Changes water tariffs, and the reminder, penalty, deposit and disconnection settings. Price changes wait for approval.
WAT012|Opens the bucket prices. View only.
WAT013|Adds, changes or deletes a bucket size and price, and changes the water rate. Price changes wait for approval.
WAT014|Saves or deletes a customer's water reading.
WIF001|Opens the devices using the Wi-Fi hotspot. View only.
WIF002|Ends a device's Wi-Fi access.
WIF003|Opens the Wi-Fi vouchers sold. View only.
WIF004|Sells a Wi-Fi voucher or cancels one.
WIF005|Opens and prints the Wi-Fi QR codes for tables.
WIF006|Replaces a table's Wi-Fi code, so the old one stops working.
WIF007|Opens the internet reports and downloads them.
`.trim().split("\n").map((l) => l.split("|") as [string, string]));

/** Address → menu, sub-menu and page. The same names and order as client/src/lib/menu.ts. */
export const PLACES: Record<string, string> = {
  "/accommodation": "Front Office → Accommodation → Room bookings",
  "/accommodation/rooms": "Front Office → Accommodation → Rooms",
  "/groups": "Front Office → Accommodation → Group bookings",
  "/guests": "Front Office → Accommodation → Guests",
  "/cancellation-rules": "Front Office → Accommodation → Cancellation rules",
  "/companies": "Front Office → Accommodation → Company accounts",
  "/booking-sites": "Front Office → Accommodation → Booking sites",
  "/online-checkin": "Front Office → Accommodation → Online check-in",
  "/assets": "Maintenance & Assets → Assets → Asset register",
  "/cashier-shift": "Front Office → Cashier shifts → My shift",
  "/cashier-shift/all": "Front Office → Cashier shifts → All shifts",
  "/cashier-shift/setup": "Front Office → Cashier shifts → Shift setup",
  "/definitions/access-codes": "System Definitions → Access codes → User access codes",
  "/definitions/permission-codes": "System Definitions → Access codes → Permission codes",
  "/definitions/prefixes": "System Definitions → Access codes → Module prefixes",
  "/system-admin/definitions": "System Definitions → General → All lookup lists",
  "/lists": "System Definitions → Food & Beverage → Tables list",
  "/lists/menu-items": "System Definitions → Food & Beverage → Menu items list",
  "/definitions/item-categories": "System Definitions → Inventory & Procurement → Item categories",
  "/definitions/units": "System Definitions → Inventory & Procurement → Units of measure",
  "/definitions/store-types": "System Definitions → Inventory & Procurement → Store types",
  "/definitions/supplier-categories": "System Definitions → Inventory & Procurement → Supplier categories",
  "/definitions/cost-centres": "System Definitions → Finance → Cost centres",
  "/definitions/income-streams": "System Definitions → Finance → Income streams",
  "/settings/taxes": "Settings → Finance → Taxes",
  "/leave/types": "System Definitions → HR → Leave types",
  "/definitions/attendance-statuses": "System Definitions → HR → Attendance statuses",
  "/definitions/shift-codes": "System Definitions → HR → Shift codes",
  "/definitions/attendance-leave-types": "System Definitions → HR → Attendance leave types",
  "/assets/categories": "System Definitions → Assets → Asset categories",
  "/facilities": "Front Office → Events → Conference & events",
  "/movie-room": "Movie Room → Seats and tickets → Movie room seats",
  "/event-sheets": "Front Office → Events → Event work sheets",
  "/movie-tickets": "Movie Room → Seats and tickets → Check movie tickets",
  "/movie-setup": "Movie Room → Set-up → Movie room setup",
  "/finance": "Finance & Accounting → Set-up and banking → Chart of Accounts",
  "/finance/periods": "Finance & Accounting → Set-up and banking → Accounting periods",
  "/finance/banking": "Finance & Accounting → Set-up and banking → Bank accounts",
  "/budgeting": "Finance & Accounting → Set-up and banking → Budgeting",
  "/finance-daily": "Finance & Accounting → Daily accounting → Receipts to post",
  "/finance-daily/bills": "Finance & Accounting → Daily accounting → Supplier bills",
  "/finance-daily/vouchers": "Finance & Accounting → Daily accounting → Payment vouchers",
  "/finance-daily/journal": "Finance & Accounting → Daily accounting → Journal entries",
  "/documents": "Finance & Accounting → Invoices and expenses → Customer invoices",
  "/documents/log": "Finance & Accounting → Invoices and expenses → Receipts sent",
  "/expenses": "Finance & Accounting → Invoices and expenses → Expenses",
  "/finance/reports": "Reports → Specialist reports → Financial reports",
  "/cash-forecast": "Finance & Accounting → Set-up and banking → Cash forecast",
  "/bar-restaurant": "Food & Beverage → Service → Orders & bills",
  "/order-pad": "Food & Beverage → Service → Order pad",
  "/kitchen": "Food & Beverage → Service → Kitchen screen",
  "/online-bookings/reservations": "Food & Beverage → Service → Table reservations",
  "/bar-restaurant/menu": "Food & Beverage → Menu and costing → Menu",
  "/fnb-costing": "Food & Beverage → Menu and costing → Food & drink costing",
  "/waste": "Food & Beverage → Service → Waste record",
  "/waste/report": "Food & Beverage → Service → Waste report",
  "/table-orders": "Food & Beverage → Service → Orders from tables",
  "/staff": "HR & Payroll → Staff and leave → Staff",
  "/attendance": "HR & Payroll → Staff and leave → Attendance",
  "/leave": "HR & Payroll → Staff and leave → Leave requests",
  "/leave/balances": "HR & Payroll → Staff and leave → Leave balances",
  "/temporary-labor-requisitions": "HR & Payroll → Staff and leave → Temporary labour",
  "/payroll": "HR & Payroll → Payroll → Payroll",
  "/payroll/advances": "HR & Payroll → Payroll → Salary advances",
  "/roster": "HR & Payroll → Staff and leave → Duty roster",
  "/my-shifts": "HR & Payroll → Staff and leave → My shifts",
  "/shop/sales": "Hotel Shop → Selling → Hotel Shop Sales",
  "/shop": "Hotel Shop → Selling → Till",
  "/shop/orders": "Hotel Shop → Selling → Online orders",
  "/shop/products": "Hotel Shop → Shop stock and set-up → Items & services",
  "/shop/stock": "Hotel Shop → Shop stock and set-up → Stock & restocking",
  "/shop/setup": "Hotel Shop → Shop stock and set-up → Shop setup",
  "/shop/reports": "Reports → Specialist reports → Shop reports",
  "/housekeeping": "Housekeeping & Inspections → Housekeeping → Rooms to clean",
  "/housekeeping/history": "Housekeeping & Inspections → Housekeeping → Cleaning history",
  "/housekeeping/laundry": "Housekeeping & Inspections → Housekeeping → Laundry",
  "/housekeeping/lost": "Housekeeping & Inspections → Housekeeping → Lost & found",
  "/housekeeping/report": "Housekeeping & Inspections → Housekeeping → Cleaning report",
  "/housekeeping/setup": "Housekeeping & Inspections → Housekeeping → Housekeeping setup",
  "/inspections": "Housekeeping & Inspections → Inspections → New inspection",
  "/inspections/records": "Housekeeping & Inspections → Inspections → Inspection records",
  "/inspections/issues": "Housekeeping & Inspections → Inspections → Issues to fix",
  "/inspections/reports": "Reports → Specialist reports → Inspection reports",
  "/inventory": "Inventory & Procurement → Stock → Stock balances",
  "/inventory/items": "Inventory & Procurement → Stock → Stock items",
  "/inventory/stores": "Inventory & Procurement → Stock → Stores",
  "/inventory/ledger": "Inventory & Procurement → Stock → Stock ledger",
  "/inventory/stock-take": "Inventory & Procurement → Stock → Stock take sheets",
  "/inventory/adjustment": "Inventory & Procurement → Stock → Stock adjustment",
  "/handover": "Front Office → Handover and incidents → Shift handover",
  "/incidents": "Front Office → Handover and incidents → Incident book",
  "/maintenance": "Maintenance & Assets → Maintenance → Job cards",
  "/maintenance/planned": "Maintenance & Assets → Maintenance → Planned maintenance",
  "/expiry": "Maintenance & Assets → Maintenance → Permits & expiry",
  "/meter-readings": "Utilities & Internet → Metering → Meter readings",
  "/purchasing": "Inventory & Procurement → Purchasing → Purchase requisitions",
  "/purchasing/orders": "Inventory & Procurement → Purchasing → Purchase orders",
  "/purchasing/receipts": "Inventory & Procurement → Purchasing → Goods receipts",
  "/purchasing/suppliers": "Inventory & Procurement → Purchasing → Suppliers",
  "/quotations": "Front Office → Quotations → Quotations",
  "/quotations/setup": "Front Office → Quotations → Quotation setup",
  "/internal-requisitions": "Inventory & Procurement → Requests → Internal requisitions",
  "/internal-requisitions/picking": "Inventory & Procurement → Requests → Picking slips",
  "/guest-reviews": "Front Office → Guest reviews → Read reviews",
  "/guest-reviews/download": "Front Office → Guest reviews → Download reviews",
  "/guest-reviews/alerts": "Front Office → Guest reviews → Review alerts",
  "/reports": "Reports → Department reports → Summary",
  "/reports/accommodation": "Reports → Department reports → Accommodation report",
  "/reports/facilities": "Reports → Department reports → Conference & movies report",
  "/reports/bar-restaurant": "Reports → Department reports → Bar & restaurant report",
  "/reports/staff": "Reports → Department reports → Personnel & payroll report",
  "/reports/expenses": "Reports → Department reports → Expenses report",
  "/reports/maintenance": "Reports → Department reports → Maintenance report",
  "/reports/budgeting": "Reports → Department reports → Budgeting report",
  "/reports/assets": "Reports → Department reports → Assets report",
  "/settings/users": "Settings → Users → Users and access",
  "/access/roles": "System Administration → Users and roles → Roles",
  "/access/people": "System Administration → Users and roles → User access",
  "/access/log": "System Administration → Users and roles → Access log",
  "/system-admin": "System Administration → Controls → Approval matrix",
  "/integrity": "System Administration → Controls → Integrity checks",
  "/message-log": "System Administration → Controls → Message log",
  "/automations": "System Administration → Set-up → Automations",
  "/system-admin/environment": "System Administration → Set-up → Test and Live",
  "/integrity/suspense": "System Administration → Controls → Integrity Suspense",
  "/settings/rates": "System Administration → Set-up → Rates",
  "/settings/company": "Settings → Hotel → Company info",
  "/settings/hotel": "Settings → Hotel → Hotel and email",
  "/settings/sms": "Settings → Email and SMS → SMS configuration",
  "/settings/wifi": "Settings → Hotel → Wi-Fi hotspot settings",
  "/settings/stamps": "Settings → Hotel → Stamps and signatures",
  "/settings/online-booking": "Settings → Hotel → Online booking",
  "/settings/daily-report": "Settings → Email and SMS → Daily report",
  "/settings/receipt-posting": "Settings → Finance → Receipts to Finance",
  "/settings/email-service": "Settings → Email and SMS → Email service",
  "/settings/transactional-email": "Settings → Email and SMS → Transactional email",
  "/settings/sms-confirmations": "Settings → Email and SMS → SMS confirmations",
  "/tenants": "Tenants → Tenancies → Overview",
  "/tenants/list": "Tenants → Tenancies → Tenant list",
  "/tenants/shops": "Tenants → Tenancies → Shops",
  "/tenants/leases": "Tenants → Tenancies → Leases",
  "/tenants/invoices": "Tenants → Rent and payments → Rent & electricity invoices",
  "/tenants/payments": "Tenants → Rent and payments → Payments",
  "/tenants/deposits": "Tenants → Rent and payments → Deposits",
  "/tenants/readings": "Tenants → Rent and payments → Electricity readings",
  "/tenants/shpms-link": "Tenants → Rent and payments → SHPMS link",
  "/vehicles": "Vehicles & Shuttle → Vehicles → Vehicles",
  "/vehicles/trips": "Vehicles & Shuttle → Trips and shuttle → Trips",
  "/vehicles/shuttle": "Vehicles & Shuttle → Trips and shuttle → Shuttle",
  "/vehicles/costs": "Vehicles & Shuttle → Vehicles → Fuel and costs",
  "/vehicles/accidents": "Vehicles & Shuttle → Vehicles → Accidents and damage",
  "/vehicles/report": "Vehicles & Shuttle → Vehicles → Vehicle report",
  "/water-sales": "Utilities & Internet → Water → Water sales",
  "/water-sales/metered": "Utilities & Internet → Water → Metered customers",
  "/water-sales/pricing": "Utilities & Internet → Water → Bucket pricing",
  "/wifi": "Utilities & Internet → Internet hotspot → Connected devices",
  "/wifi/vouchers": "Utilities & Internet → Internet hotspot → Vouchers",
  "/wifi/tables": "Utilities & Internet → Internet hotspot → Table QR codes",
  "/wifi/reports": "Reports → Specialist reports → Internet reports",
};

/** Codes used somewhere other than their own page, or on more pages than one. */
export const ELSEWHERE: Record<string, string> = {
  ACC026: "Front Office → Accommodation → Room bookings and Group bookings, Front Office → Events → Conference & events, and Food & Beverage → Service → Orders & bills",
  AST005: "Maintenance & Assets → Assets → Asset register, and System Definitions → Assets → Asset categories",
  DEF012: "Food & Beverage → Menu and costing → Menu",
  HSK002: "Housekeeping & Inspections → Housekeeping → Rooms to clean. Also on Rooms and Room bookings",
  MNT002: "Maintenance & Assets → Maintenance → Job cards. Also on the Housekeeping screens",
  PUR010: "Inventory & Procurement → Purchasing → Goods receipts. Also on Purchase orders",
  SYS006: "No longer used",
  SYS018: "No page of its own",
  SYS019: "Bill settings on Supplier bills, Automatic billing settings on Meter readings, and the deposit accounts on Metered customers",
  SYS020: "Top of the menu → Daily close report, and Settings → Email and SMS → Daily report",
};
