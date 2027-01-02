// The Settings menu: one screen for each item, each with its own view and change permission (shared/access-codes.ts).
import { Link } from "wouter";
import { PageHeader } from "@/components/stat-card";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Bad, Loading } from "@/components/page-parts";
import { ChangeWith } from "@/components/view-only";
import { CompanyInfoSettingsTab } from "@/components/company-info-settings";
import { DailyReportSettingsTab } from "@/components/daily-report-settings";
import { OfficeAlertsCard } from "@/components/office-alerts-settings";
import { OnlineBookingSettingsTab } from "@/components/online-booking-settings";
import { ReceiptPostingSettingsTab } from "@/components/receipt-posting-settings";
import { LogoCard, SignaturesCard } from "@/components/signature-settings";
import { SignInSecurityCard } from "@/components/sign-in-security";
import { StampSettingsCard } from "@/components/stamp-settings";
import { WifiPackagesCard } from "@/components/wifi-packages";
import { WifiSettingsCard } from "@/components/wifi-settings";
import { mayOpen, useCurrentUser } from "@/hooks/use-auth";
import { EmailServiceForm, SaveButton, SmsConfirmationsForm, SmsForm, TextField, TransactionalEmailForm, useTextFields } from "./messages";
import { TaxesList } from "./taxes";
import { UsersList } from "./users";

const Page = ({ title, text, children }: { title: string; text: string; children: React.ReactNode }) => (
  <div className="w-full space-y-4 p-4 sm:p-6"><PageHeader title={title} description={text} />{children}</div>
);

function HotelDetails() {
  const s = useTextFields("hotel", "Hotel details saved"), mail = s.f.hotelEmail.trim();
  if (!s.data) return s.error ? <Bad e={s.error} /> : <Loading />;
  return (
    <Card className="space-y-4 p-5" data-testid="card-hotel-details">
      <h2 className="text-sm font-semibold">Hotel details</h2>
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField of={s} name="hotelName" label="Hotel name" req />
        <TextField of={s} name="hotelAddress" label="Address (optional)" />
        <TextField of={s} name="hotelPhone" label="Phone (optional)" />
        <TextField of={s} name="hotelEmail" label="Email (optional)" type="email" />
      </div>
      <SaveButton of={s} bad={!s.f.hotelName.trim() ? "Enter the hotel name." : mail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail) ? "Enter a valid email." : ""} />
    </Card>
  );
}

const RIGHTS = [["Roles", "/access/roles"], ["User access", "/access/people"], ["Access log", "/access/log"]];
function UsersScreen() {
  const { data: user } = useCurrentUser(), open = RIGHTS.filter(([, url]) => mayOpen(user, url));
  return (
    <Page title="Users and access" text="Who can sign in, and how sign-in is protected.">
      {open.length > 0 && <div className="flex flex-wrap gap-2" data-testid="links-access">{open.map(([name, url]) => <Button key={url} size="sm" variant="outline" asChild><Link href={url}>{name}</Link></Button>)}</div>}
      <UsersList />
      <ChangeWith code="SYS043"><SignInSecurityCard /></ChangeWith>
    </Page>
  );
}
function CompanyScreen() {
  const { data: user } = useCurrentUser();
  return <Page title="Company info" text="Registration, tax numbers and how to pay, as printed on documents."><ChangeWith code="SYS028"><CompanyInfoSettingsTab hotel={mayOpen(user, "/settings/hotel")} onlineBooking={mayOpen(user, "/settings/online-booking")} /></ChangeWith></Page>;
}

export const SCREENS: [string, () => JSX.Element][] = [
  ["/settings/company", CompanyScreen],
  ["/settings/hotel", () => <Page title="Hotel and email" text="The hotel's name and contact details, and who is emailed at the office."><ChangeWith code="SYS030"><HotelDetails /><OfficeAlertsCard /></ChangeWith></Page>],
  ["/settings/stamps", () => <Page title="Stamps and signatures" text="The stamp, signatures and logo printed on documents."><ChangeWith code="SYS036"><StampSettingsCard /><SignaturesCard /><LogoCard /></ChangeWith></Page>],
  ["/settings/online-booking", () => <Page title="Online booking" text="What guests can book on the public page, and the M-Pesa details they pay to."><OnlineBookingSettingsTab /></Page>],
  ["/settings/wifi", () => <Page title="Wi-Fi hotspot settings" text="Packages, voucher price, time limits, device limits and the login page address."><ChangeWith code="SYS034"><WifiSettingsCard /><WifiPackagesCard /></ChangeWith></Page>],
  ["/settings/email-service", () => <Page title="Email service" text="The provider that sends every email from the system."><EmailServiceForm /></Page>],
  ["/settings/transactional-email", () => <Page title="Transactional email" text="Invoices and receipts emailed to guests."><TransactionalEmailForm /></Page>],
  ["/settings/sms", () => <Page title="SMS configuration" text="The provider that sends every SMS from the system."><SmsForm /></Page>],
  ["/settings/sms-confirmations", () => <Page title="SMS confirmations" text="Whether SMS messages go out."><SmsConfirmationsForm /></Page>],
  ["/settings/daily-report", () => <Page title="Daily report" text="The daily close report: when it goes out and who gets it."><DailyReportSettingsTab /></Page>],
  ["/settings/taxes", () => <Page title="Taxes" text="Tax rates and the income each one applies to."><TaxesList /></Page>],
  ["/settings/receipt-posting", () => <Page title="Receipts to Finance" text="The accounts that receipts post to."><ChangeWith code="SYS042"><ReceiptPostingSettingsTab /></ChangeWith></Page>],
  ["/settings/users", UsersScreen],
];
