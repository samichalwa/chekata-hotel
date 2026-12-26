import { WaitingChanges } from "@/components/waiting-changes";
import { poLabel, typeText } from "@shared/orders";
import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { BookOpen, FileText, IdCard, Landmark, Lock, Package, Pencil, Plus, ShoppingCart, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useIsMobile } from "@/hooks/use-mobile";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { formatDate } from "@/lib/format";
import { PAYMENT_TERMS, SUPPLIER_STATUSES, SUPPLIER_TYPES, supplierStatus, supplierType, type SupplierCard, type SupplierOptions } from "@shared/supplier-card";
import { amount, CardDialog, countOf, DARK_BUTTON, day, Fact, Guarded, HEAD, List, money, RecordButtons, SHEET, TITLE, usePage, words, type Screen } from "./inventory/card-parts";
import { errorText, Field } from "./inventory/item-form";

const API = "/api/purchasing/suppliers", NONE = "none", DEAD = ["cancelled", "rejected"];
const sum = <T,>(rows: T[], f: (r: T) => number) => rows.reduce((t, r) => t + f(r), 0);
const RECORDS = [["orders", "Linked POs", ShoppingCart], ["items", "Items & SKUs", Package], ["bills", "Supplier bills", FileText]] as const;
const STEPS = [["supplier", "Supplier"], ["contact", "Contact"], ["bank", "Bank"], ["accounts", "Accounts & terms"], ["items", "Items & SKUs"]] as const;
export const useSupplierOptions = (enabled = true) => useQuery<SupplierOptions>({ queryKey: [`${API}/options`], enabled, staleTime: 0 });
const days = (d: number | null) => (d == null ? "Not set" : d === 0 ? "Same day" : `${d} day${d === 1 ? "" : "s"}`);
export const StatusBadge = ({ status }: { status: string }) => <Badge className="whitespace-nowrap" variant={status === "active" ? "secondary" : status === "inactive" ? "outline" : "destructive"}>{supplierStatus(status)}</Badge>;

export function SupplierCardDialog({ supplierId, start, onClose, canEdit }: { supplierId: number | null; start?: string | null; onClose: () => void; canEdit: boolean }) {
  const { data: c, isError, error } = useQuery<SupplierCard>({ queryKey: [API, supplierId, "card"], enabled: !!supplierId, staleTime: 0 });
  const { data: o } = useSupplierOptions(!!supplierId);
  const category = c?.category ? o?.categories.find((x) => x.code === c.category)?.label ?? c.category : null;
  const m = c && "balance" in c.money ? c.money : null, b = c?.bank.details;
  const screens: Screen[] = !c ? [] : [
    { key: "orders", main: true, label: "Linked POs", icon: ShoppingCart, ...countOf(c.orders), note: "Amounts in KES. Latest 200 records. Totals leave out cancelled and rejected orders.", body: <Guarded data={c.orders} when={(r) => r.at} totals={(l) => { const k = l.filter((r) => !DEAD.includes(r.status)); return [["Orders", String(k.length)], ["Order value", amount(sum(k, (r) => r.amount))], ["Received", amount(sum(k, (r) => r.received))]]; }} find={(r) => `${r.number} ${poLabel(r.status)}`} empty="No purchase orders for this supplier."
      cols={[["Order", (r) => r.number], ["Date", (r) => day(r.at)], ["Type", (r) => typeText(r.type)], ["Status", (r) => poLabel(r.status)], ["Received", (r) => amount(r.received), true], ["Order value", (r) => amount(r.amount), true]]} /> },
    { key: "items", main: true, label: "Items & SKUs", icon: Package, count: c.items.length, note: "Linked items, and anything ordered from this supplier. Prices in KES.", body: <List rows={c.items} find={(r) => `${r.code} ${r.name} ${r.sku ?? ""}`} empty="No items linked or ordered yet."
      cols={[["Item", (r) => r.name], ["Stock code", (r) => r.code], ["Supplier's SKU", (r) => r.sku ?? "—"], ["Last ordered", (r) => (r.lastAt ? day(r.lastAt) : "—")], ["Last price", (r) => amount(r.lastPrice), true]]} /> },
    { key: "bills", main: true, label: "Supplier bills", icon: FileText, ...countOf(c.bills), note: "Amounts in KES. Latest 200 records. Billed counts approved bills only.", body: <Guarded data={c.bills} when={(r) => Date.parse(r.date)} totals={(l) => { const k = l.filter((r) => ["To pay", "Part paid", "Paid"].includes(r.status)); return [["Billed", amount(sum(k, (r) => r.total))], ["Paid", amount(sum(k, (r) => r.total - r.balance))], ["Balance due", amount(sum(k, (r) => r.balance))]]; }} find={(r) => `${r.number} ${r.invoice} ${r.status}`} empty="No bills from this supplier."
      cols={[["Bill", (r) => r.number], ["Invoice", (r) => r.invoice], ["Date", (r) => formatDate(r.date)], ["Due", (r) => formatDate(r.due)], ["Status", (r) => r.status], ["Total", (r) => amount(r.total), true], ["Balance", (r) => amount(r.balance), true]]} /> },
    { key: "details", label: "Business details", icon: IdCard, small: true, body: (
      <dl className="grid grid-cols-2 gap-x-4 gap-y-4 py-1 sm:grid-cols-3 sm:gap-5">
        <Fact label="Supplier code">{c.code ?? "—"}</Fact><Fact label="Supplier type">{supplierType(c.type)}</Fact><Fact label="Category">{category ?? "—"}</Fact>
        <Fact label="Business registration">{c.registrationNumber ?? "—"}</Fact><Fact label="KRA PIN">{c.kraPin ?? "—"}</Fact><Fact label="Status">{supplierStatus(c.status)}</Fact>
        <div className="col-span-full"><dt className="text-xs text-muted-foreground">Email</dt><dd className="break-all text-sm font-medium">{c.email ?? "—"}</dd></div>
        <div className="col-span-full"><dt className="text-xs text-muted-foreground">Physical / street address</dt><dd className="line-clamp-3 whitespace-pre-wrap text-sm font-medium">{c.address ?? "—"}</dd></div>
        {c.notes && <div className="col-span-full"><dt className="text-xs text-muted-foreground">Notes</dt><dd className="line-clamp-5 whitespace-pre-wrap text-sm">{c.notes}</dd></div>}
      </dl>) },
    { key: "bank", label: "Bank details", icon: Landmark, small: true, locked: !b, body: b ? (
      <dl className="grid gap-4 py-1 sm:grid-cols-2 sm:gap-5"><Fact label="Bank name">{b.name ?? "—"}</Fact><Fact label="Bank branch / sort code">{b.branch ?? "—"}</Fact><Fact label="Account name">{b.accountName ?? "—"}</Fact><Fact label="Account number">{b.accountNumber ?? "—"}</Fact></dl>
    ) : <Guarded data={{ needs: c.bank.needs! }} cols={[]} empty="" /> },
    { key: "accounts", label: "Accounts & terms", icon: BookOpen, small: true, body: (
      <dl className="grid gap-5 py-1 sm:grid-cols-2">
        <Fact label="Expense / purchase account" sub="Direct orders, and bills with no order">{c.expenseAccount ?? "Chosen each time"}</Fact>
        <Fact label="Accounts payable account">{c.payableAccount ?? "2000 · Accounts Payable"}</Fact>
        <Fact label="Payment terms">{c.paymentTerms ?? "Not set"}</Fact><Fact label="Delivery lead time">{days(c.leadDays)}</Fact>
      </dl>) },
  ];
  return (
    <CardDialog key={`${supplierId ?? 0}-${start ?? ""}`} start={start} open={!!supplierId} onClose={onClose} testId="dialog-supplier-card" name={c?.name ?? "Supplier card"} sub={c ? [c.code, supplierType(c.type) === "Both" ? "Inventory and service" : supplierType(c.type), category].filter(Boolean).join(" · ") : ""}
      waiting={c ? undefined : isError ? errorText((error as Error).message) : "Loading…"} badges={c && <StatusBadge status={c.status} />} screens={screens}
      face={c && <>
        {m && <div className="flex items-end justify-between gap-4">
          <div className="min-w-0" data-testid="card-balance"><div className="text-xs text-muted-foreground">Balance due</div>
            <div className="truncate text-2xl font-semibold leading-tight tabular-nums sm:text-3xl">{money(m.balance)}</div><div className={`text-xs tabular-nums ${m.overdue > 0 ? "font-medium text-destructive" : "text-muted-foreground"}`}>{m.overdue > 0 ? `${money(m.overdue)} overdue` : m.credit > 0 ? `Credit to come off ${money(m.credit)}` : "Nothing overdue"}</div></div>
          <div className="shrink-0 text-right" data-testid="card-spend"><div className="text-xs text-muted-foreground">Spend this year</div><div className="text-lg font-semibold tabular-nums sm:text-xl">{money(m.year)}</div><div className="text-xs tabular-nums text-muted-foreground">Total {money(m.total)}</div></div>
        </div>}
        {c.status !== "active" && <p className="rounded-md bg-destructive/10 px-3 py-1.5 text-xs text-destructive" data-testid="text-supplier-blocked">{supplierStatus(c.status)}: no new orders. Bills already owed can still be paid.</p>}
        <dl className={`grid grid-cols-2 gap-x-4 gap-y-2.5 sm:grid-cols-3 sm:gap-y-3 ${m ? "border-t border-border/70 pt-3" : ""}`}>
          <Fact id="contact" label="Primary contact">{c.contact ?? "—"}</Fact>
          <Fact id="phone" label="Mobile / WhatsApp">{c.phone ? <a className="hover:underline" href={`tel:${c.phone.replace(/[^\d+]/g, "")}`}>{c.phone}</a> : "—"}</Fact>
          <Fact id="email" label="Email">{c.email ? <a className="hover:underline" title={c.email} href={`mailto:${c.email}`}>{c.email}</a> : "—"}</Fact>
          <Fact id="pin" label="KRA PIN">{c.kraPin ?? "—"}</Fact>
          <Fact id="terms" label="Payment terms">{c.paymentTerms ?? "Not set"}</Fact>
          <Fact id="lead" label="Delivery lead time">{days(c.leadDays)}</Fact>
        </dl>
      </>}
      action={c && canEdit && <SupplierFormDialog supplierId={c.id} trigger={<Button size="sm" variant="outline" className={DARK_BUTTON} data-testid="button-card-edit"><Pencil className="mr-1 h-4 w-4" /> Edit<span className="-ml-1 hidden sm:inline">supplier</span></Button>} />}
    />
  );
}

export function SupplierFormDialog({ supplierId, trigger }: { supplierId?: number; trigger: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const [record, setRecord] = useState<string | null>(null), [saved, setSaved] = useState<number | null>(null);
  const { data: card, isError, error } = useQuery<SupplierCard>({ queryKey: [API, supplierId, "card"], enabled: open && !!supplierId, staleTime: 0, gcTime: 0, refetchOnWindowFocus: false });
  const { data: options, error: oError } = useSupplierOptions(open);
  return (<>
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className={`${SHEET} sm:max-w-2xl`} data-testid="dialog-supplier-form">
        <DialogHeader className={HEAD}><DialogTitle className={`${TITLE} truncate leading-snug`}>{supplierId ? `Edit supplier${card ? `: ${card.name}` : ""}` : "New supplier"}</DialogTitle><DialogDescription className="sr-only">Supplier details, contact, bank, accounts and linked items</DialogDescription></DialogHeader>
        <RecordButtons screens={RECORDS} onOpen={setRecord} hide={(k) => !!card && ((k === "orders" && !card.orders.rows) || (k === "bills" && !card.bills.rows))} waiting={supplierId ? undefined : "These open once the supplier is saved."} />
        {supplierId && <SupplierCardDialog supplierId={record ? supplierId : null} start={record} onClose={() => setRecord(null)} canEdit={false} />}
        {options && (!supplierId || card) ? <SupplierForm card={supplierId ? card : undefined} o={options} done={(id) => { setOpen(false); if (!supplierId) setSaved(id); }} />
          : <p className="px-6 py-8 text-sm text-muted-foreground">{isError ? errorText((error as Error).message) : oError ? errorText((oError as Error).message) : "Loading…"}</p>}
      </DialogContent>
    </Dialog>
    {/* A new supplier goes straight to its card. */}
    {!supplierId && <SupplierCardDialog supplierId={saved} onClose={() => setSaved(null)} canEdit />}
  </>);
}

function SupplierForm({ card: c, o, done }: { card?: SupplierCard; o: SupplierOptions; done: (id: number) => void }) {
  const { toast } = useToast(), phone = useIsMobile();
  const bank = c?.bank.details, bankLocked = !!c && !bank;
  const [f, setF] = useState({
    code: c?.code ?? "", name: c?.name ?? "", type: c?.type ?? "both", category: c?.category ?? "", status: c?.status ?? "active", registrationNumber: c?.registrationNumber ?? "", kraPin: c?.kraPin ?? "", notes: c?.notes ?? "",
    contactPerson: c?.contact ?? "", phone: c?.phone ?? "", email: c?.email ?? "", address: c?.address ?? "",
    bankName: bank?.name ?? "", bankBranch: bank?.branch ?? "", bankAccountName: bank?.accountName ?? "", bankAccountNumber: bank?.accountNumber ?? "",
    expenseAccountId: c?.expenseAccountId ? String(c.expenseAccountId) : "", payableAccountId: c?.payableAccountId ? String(c.payableAccountId) : "", paymentTerms: c?.paymentTerms ?? "", leadDays: c?.leadDays == null ? "" : String(c.leadDays),
  });
  const [items, setItems] = useState(() => (c?.items ?? []).filter((x) => x.linked).map((x) => ({ itemId: String(x.itemId), sku: x.sku ?? "", label: `${x.code} · ${x.name}` })));
  const per = phone ? 3 : 4, page = usePage(items, per);
  const [step, setStep] = useState<string>("supplier"), [problem, setProblem] = useState("");
  const set = (k: keyof typeof f, v: string) => { setProblem(""); setF((x) => ({ ...x, [k]: v })); };
  const save = useMutation({
    mutationFn: async () => {
      const { bankName, bankBranch, bankAccountName, bankAccountNumber, ...rest } = f, typed = { bankName, bankBranch, bankAccountName, bankAccountNumber };
      const body = { ...rest, expenseAccountId: Number(f.expenseAccountId) || null, payableAccountId: Number(f.payableAccountId) || null, leadDays: f.leadDays.trim() === "" ? null : Number(f.leadDays), items: items.filter((x) => x.itemId).map((x) => ({ itemId: Number(x.itemId), sku: x.sku })), ...(bankLocked || (!c && !Object.values(typed).some((v) => v.trim())) ? {} : typed) };
      return (await apiRequest(c ? "PATCH" : "POST", c ? `${API}/${c.id}` : API, body)).json() as Promise<{ id: number }>;
    },
    onSuccess: (s) => {
      queryClient.invalidateQueries({ queryKey: [API] });
      queryClient.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith("/api/finance/supplier-bills") });
      toast({ title: c ? "Supplier updated" : "Supplier created" });
      done(s.id);
    },
    onError: (e: Error) => setProblem(errorText(e.message)),
  });
  const submit = (e: React.FormEvent) => {
    e.preventDefault(); e.stopPropagation();
    const missing = !f.name.trim() ? "Enter the legal business name." : c && !f.code.trim() ? "Enter the supplier code." : "";
    setProblem(missing);
    if (missing) setStep("supplier"); else save.mutate();
  };
  const text = (k: keyof typeof f, label: string, extra: { req?: boolean; hint?: string; className?: string; placeholder?: string; type?: string; inputMode?: "tel" | "email" | "numeric"; disabled?: boolean } = {}) => {
    const { req, hint, className, ...rest } = extra;
    return <Field className={className} label={label} required={req} hint={hint} id={`sup-${k}`}><Input id={`sup-${k}`} autoComplete="off" value={f[k]} onChange={(e) => set(k, e.target.value)} data-testid={`input-supplier-${k}`} {...rest} /></Field>;
  };
  const pick = (k: keyof typeof f, label: string, list: { value: string; label: string }[], none?: string, hint?: string, className?: string) => (
    <Field className={className} label={label} hint={hint} id={`sup-${k}`}>
      <Select value={f[k] || NONE} onValueChange={(v) => set(k, v === NONE ? "" : v)}>
        <SelectTrigger id={`sup-${k}`} data-testid={`select-supplier-${k}`}><SelectValue /></SelectTrigger>
        <SelectContent>{none && <SelectItem value={NONE}>{none}</SelectItem>}{list.map((x) => <SelectItem key={x.value} value={x.value}>{x.label}</SelectItem>)}</SelectContent>
      </Select>
    </Field>);
  const pairs = (l: readonly (readonly [string, string])[]) => l.map(([value, label]) => ({ value, label }));
  const account = (l: SupplierOptions["expense"], id: string, now: string | null | undefined) => [...(id && !l.some((a) => String(a.id) === id) ? [{ value: id, label: now ?? `Account ${id}` }] : []), ...l.map((a) => ({ value: String(a.id), label: `${a.code} · ${a.name}` }))];
  const cat = o?.categories.find((x) => x.code === f.category), from = (l: SupplierOptions["expense"], id?: number | null) => { const a = id ? l.find((x) => x.id === id) : null; return a ? `From the category: ${a.code} · ${a.name}` : null; };
  const keep = (l: { value: string; label: string }[], now: string | null | undefined) => (now && !l.some((x) => x.value === now) ? [{ value: now, label: now }, ...l] : l);
  return (
    <form onSubmit={submit} className="min-w-0 space-y-3 px-4 pb-4 pt-2 sm:space-y-4 sm:px-6 sm:pb-5" noValidate>
      <div className="-mx-1 flex justify-between border-b border-border sm:mx-0 sm:justify-start sm:gap-6" role="tablist" aria-label="Parts of the supplier">
        {STEPS.filter(([k]) => k !== "bank" || !bankLocked).map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={step === k} onClick={() => setStep(k)} data-testid={`button-form-${k}`}
          className={`-mb-px whitespace-nowrap border-b-2 px-1 py-2 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:text-[13px] ${step === k ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"}`}>{phone && k === "accounts" ? "Accounts" : phone && k === "items" ? "Items" : l}</button>)}
      </div>
      <div className="space-y-3 sm:min-h-[15rem] sm:space-y-4" role="tabpanel">
        {step === "supplier" && <div className="grid grid-cols-2 gap-3 sm:grid-cols-6 sm:gap-4">
          {text("name", "Legal business name", { req: true, className: "col-span-2 sm:col-span-4" })}
          {text("code", "Supplier code", { req: !!c, className: "sm:col-span-2", placeholder: c ? undefined : "Numbered for you" })}
          {pick("status", "Status", pairs(SUPPLIER_STATUSES), undefined, undefined, "sm:col-span-2")}
          {pick("type", "Supplier type", pairs(SUPPLIER_TYPES), undefined, undefined, "sm:col-span-2")}
          {pick("category", "Category", keep(o.categories.filter((x) => x.active || x.code === f.category).map((x) => ({ value: x.code, label: x.label })), f.category), "Not set", undefined, "sm:col-span-2")}
          {text("registrationNumber", "Business registration", { className: "sm:col-span-3" })}
          {text("kraPin", "KRA PIN", { className: "sm:col-span-3", placeholder: "e.g. P051234567X" })}
          {f.status !== "active" ? <p className="col-span-full text-xs text-muted-foreground">{supplierStatus(f.status)} suppliers can't be given new orders.</p> : null}
        </div>}
        {step === "contact" && <div className="grid grid-cols-2 gap-3 sm:gap-4">
          {text("contactPerson", "Primary contact name")}
          {text("phone", "Mobile / WhatsApp", { type: "tel", inputMode: "tel", placeholder: "e.g. 0712 345 678" })}
          {text("email", "Email", { type: "email", inputMode: "email", className: "col-span-2" })}
          <Field className="col-span-2" label="Physical / street address" id="sup-address"><Textarea id="sup-address" rows={2} className="min-h-0 resize-none" value={f.address} onChange={(e) => set("address", e.target.value)} data-testid="input-supplier-address" /></Field>
          <Field className="col-span-2" label="Notes (optional)" id="sup-notes"><Textarea id="sup-notes" rows={1} className="min-h-0 resize-none" value={f.notes} onChange={(e) => set("notes", e.target.value)} data-testid="input-supplier-notes" /></Field>
        </div>}
        {step === "bank" && <>
          {c && <WaitingChanges type="supplier_payment_details" target={`supplier:${c.id}`} />}
          <div className="grid gap-3 sm:grid-cols-2 sm:gap-4">{text("bankName", "Bank name")}{text("bankBranch", "Bank branch / sort code")}{text("bankAccountName", "Bank account name")}{text("bankAccountNumber", "Bank account number", { inputMode: "numeric" })}</div>
          <p className="text-xs text-muted-foreground">Accounting and the office are told whenever these change.</p>
        </>}
        {step === "accounts" && <div className="grid gap-3 sm:grid-cols-2 sm:gap-4">
          {pick("expenseAccountId", "Expense / purchase account", account(o.expense, f.expenseAccountId, c?.expenseAccount), from(o.expense, cat?.expenseId) ?? "Chosen each time", "Filled in on direct orders, and on bills with no order. Stock uses the item's own account.")}
          {pick("payableAccountId", "Accounts payable account", account(o.payable, f.payableAccountId, c?.payableAccount), from(o.payable, cat?.payableId) ? from(o.payable, cat?.payableId)! : o.payable.length ? `Usual: ${o.payable[0].code} · ${o.payable[0].name}` : "Not set")}
          {pick("paymentTerms", "Payment terms", keep(PAYMENT_TERMS.map((x) => ({ value: x, label: x })), c?.paymentTerms), "Not set", "Sets the due date on bills.")}
          {text("leadDays", "Delivery lead time (days)", { type: "number", inputMode: "numeric" })}
        </div>}
        {step === "items" && <>
          {!items.length && <p className="text-sm text-muted-foreground">Link the items this supplier sells, with the supplier's own code for each. Items already ordered show on the card by themselves.</p>}
          {page.shown.map((x, k) => { const i = page.first + k, used = new Set(items.map((y) => y.itemId)); return (
            <div key={i} className="grid grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)_auto] gap-2">
              <Select value={x.itemId} onValueChange={(v) => { setProblem(""); setItems((l) => l.map((y, j) => (j === i ? { ...y, itemId: v } : y))); }}>
                <SelectTrigger aria-label="Stock item" data-testid={`select-supplier-item-${i}`}><SelectValue placeholder="Choose the item" /></SelectTrigger>
                <SelectContent>{x.itemId && !o.items.some((y) => String(y.id) === x.itemId) && <SelectItem value={x.itemId}>{x.label}</SelectItem>}{o.items.filter((y) => String(y.id) === x.itemId || !used.has(String(y.id))).map((y) => <SelectItem key={y.id} value={String(y.id)}>{y.code} · {y.name}</SelectItem>)}</SelectContent>
              </Select>
              <Input aria-label="Supplier's SKU" placeholder="Supplier's SKU" value={x.sku} onChange={(e) => setItems((l) => l.map((y, j) => (j === i ? { ...y, sku: e.target.value } : y)))} data-testid={`input-supplier-sku-${i}`} />
              <Button type="button" size="icon" variant="ghost" title="Remove" aria-label="Remove item" onClick={() => setItems((l) => l.filter((_, j) => j !== i))}><X className="h-4 w-4" /></Button>
            </div>); })}
          {page.pager}
          {items.length < 200 && <Button type="button" size="sm" variant="outline" onClick={() => { setItems((l) => [...l, { itemId: "", sku: "", label: "" }]); page.go(Math.floor(items.length / per)); }} data-testid="button-add-supplier-item"><Plus className="mr-1 h-4 w-4" /> Link item</Button>}
        </>}
      </div>
      <div className="flex items-center justify-end gap-3">
        {problem && <p role="alert" className="min-w-0 flex-1 rounded-md bg-destructive/10 px-3 py-2 text-[13px] leading-snug text-destructive" data-testid="text-supplier-problem">{problem}</p>}
        <Button type="submit" className="shrink-0" disabled={save.isPending} data-testid="button-save-supplier">{save.isPending ? "Saving..." : "Save supplier"}</Button>
      </div>
    </form>
  );
}
