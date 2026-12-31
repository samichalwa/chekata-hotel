import type { Settings } from "./schema";

/**
 * The values each Settings screen may read and save. Every screen has its own address (/api/settings/<section>) and its own
 * permission codes, so someone given one screen never sees or changes what is on another.
 * `see`: shown on the screen but changed elsewhere. `secret`: never sent to the page, only whether one is saved.
 */
type Section = { saves: readonly (keyof Settings)[]; see?: readonly (keyof Settings)[]; secret?: keyof Settings };
export const SETTINGS_SECTIONS = {
  company: {
    saves: ["companyLegalName", "companyRegistrationNumber", "companyBusinessPermitNumber", "companyKraPin", "companyVatNumber", "companyExtraFields", "invoiceShowCompanyIds", "invoiceShowBank", "invoiceBankName", "invoiceBankAccountName", "invoiceBankAccountNumber", "invoiceBankBranch", "invoiceBankSwift", "invoiceShowMpesa", "invoicePaymentNote"],
    see: ["hotelName", "mpesaPaymentType", "mpesaNumber", "mpesaAccountNumber", "mpesaBusinessName"],
  },
  hotel: { saves: ["hotelName", "hotelAddress", "hotelPhone", "hotelEmail", "officeAlertEmails"] },
  "email-service": { saves: ["emailProvider", "emailApiKey", "emailFrom", "emailFromName", "mailgunDomain"], secret: "emailApiKey" },
  "transactional-email": { saves: ["invoicesEnabled"], see: ["emailProvider", "emailFrom"] },
  sms: { saves: ["smsProvider", "smsUsername", "smsApiKey", "smsSenderId"], secret: "smsApiKey" },
  "sms-confirmations": { saves: ["smsEnabled"], see: ["smsProvider", "smsSenderId"] },
  wifi: { saves: ["wifiPricePerMb", "wifiVoucherDays", "wifiVoucherDevices", "wifiPatronHours", "wifiPatronDevices", "wifiStaffHours", "wifiStaffDevices", "wifiGuestDevices", "wifiGuestEndTime", "wifiNetworkName", "wifiPortalUrl"] },
  "online-booking": {
    saves: ["publicRoomBookingEnabled", "publicRoomPayPercent", "publicRoomMaxNights", "publicRoomAdvanceDays", "publicRoomCheckInTime", "publicRoomCheckOutTime", "publicMovieBookingEnabled", "publicTableBookingEnabled", "mpesaPaymentType", "mpesaNumber", "mpesaAccountNumber", "mpesaBusinessName", "mpesaMessageMaxAgeHours", "onlineHoldHours", "onlineMaxUnpaid", "onlinePhoneCode", "publicTableDeposit", "publicTableMaxParty", "publicTableOpenTime", "publicTableCloseTime", "publicMovieMaxSeats", "publicBookingNote"],
    see: ["hotelName", "smsEnabled", "smsProvider"],
  },
  "daily-report": { saves: ["dailyReportEnabled", "dailyReportTime", "dailyReportEmails", "dailyReportSmsPhones", "dailyReportWhatsappPhone", "dailyReportPush"] },
  "receipt-posting": { saves: ["receiptPosting"] },
  "sign-in": { saves: ["loginMaxAttempts", "loginLockMinutes"] },
} as const satisfies Record<string, Section>;
export type SettingsSection = keyof typeof SETTINGS_SECTIONS;
/** What a screen receives. `keySaved` says a secret is stored, without showing it. */
export type SectionValues = Partial<Settings> & { keySaved?: boolean };
