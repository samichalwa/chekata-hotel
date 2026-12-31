// Movie tickets for a receipt printer, and the poster with the booking QR code.
import { qrSvg } from "@/components/qr-code";
import chekataLogo from "@/assets/chekata-logo.jpg";
import type { MovieSeatBooking, MovieShow } from "@shared/schema";

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const day = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
/** Prints through a hidden frame, so no pop-up can be blocked. */
function printHtml(html: string) {
  document.getElementById("movie-print-frame")?.remove();
  const f = document.createElement("iframe"); f.id = "movie-print-frame"; f.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0";
  f.onload = () => { f.contentWindow?.focus(); f.contentWindow?.print(); }; f.srcdoc = html; document.body.appendChild(f);
}
const ticketHref = (code: string, test: boolean) => `${window.location.origin}/#/ticket/${code}${test ? "?env=test" : ""}`;
export function ticketsHtml(seats: { b: MovieSeatBooking; show: MovieShow }[], width: 58 | 80, test: boolean, review = false) {
  return `<!doctype html><html><head><meta charset="utf-8"><title>Movie tickets</title><style>@page{size:${width}mm auto;margin:0}*{box-sizing:border-box}body{width:${width}mm;margin:0;font:${width === 58 ? 11 : 12}px/1.35 Arial,sans-serif;color:#000}
    .t{padding:3mm;text-align:center;break-after:page}.t:last-child{break-after:auto}.b{font-weight:700}.name{font-size:1.3em;font-weight:700;overflow-wrap:anywhere}.seat{font-size:2.4em;font-weight:700;line-height:1.1}.qr{width:${width === 58 ? 38 : 46}mm;margin:2mm auto}.qr svg{display:block;width:100%;height:auto}.code{font-size:1.15em;font-weight:700;letter-spacing:1px}hr{border:0;border-top:1px dashed #000;margin:2mm 0}</style></head><body>${seats.map(({ b, show }) => `<div class="t">${test ? '<div class="b">TEST COMPANY</div>' : ""}<div class="b">THE CHEKATA · MOVIE ROOM</div><hr><div class="name">${esc(show.name)}</div><div class="b">${esc(day(show.showDate))}</div><div class="b">${esc(show.startTime)}${show.endTime ? ` to ${esc(show.endTime)}` : ""}</div><div>Seat</div><div class="seat">${esc(b.seatRow)}${b.seatNumber}</div>${b.ticketType ? `<div>${esc(b.ticketType)}</div>` : ""}<div class="qr">${qrSvg(ticketHref(b.ticketCode!, test), 6, 2)}</div><div class="code">${esc(b.ticketCode)}</div><div>${esc(b.guestName)}</div><hr><div>Valid once, only for this show, date and time.</div>${review ? '<div style="margin-top:1mm">After the show, scan this code with your phone to leave a review.</div>' : ""}</div>`).join("")}</body></html>`;
}
export const printTickets = (seats: { b: MovieSeatBooking; show: MovieShow }[], width: 58 | 80, test: boolean, review = false) => printHtml(ticketsHtml(seats, width, test, review));

/** Short enough to type when a camera doesn't read the code. */
export const MOVIE_PAGE = () => `${window.location.origin}/movies`;
export function posterHtml(width: 58 | 80 | null) {
  const small = width !== null, url = MOVIE_PAGE();
  return `<!doctype html><html><head><meta charset="utf-8"><title>Movie room booking QR code</title><style>@page{size:${small ? `${width}mm auto` : "A4"};margin:${small ? 0 : "12mm"}}*{box-sizing:border-box}body{margin:0;${small ? `width:${width}mm;padding:3mm;` : ""}font-family:Arial,sans-serif;color:#1d1d1d;text-align:center}
    img{width:${small ? 18 : 34}mm;border-radius:3mm}h1{font-size:${small ? 17 : 44}px;margin:${small ? "2mm 0" : "6mm 0 2mm"}}.s{font-size:${small ? 11 : 19}px;margin:0}.qr{width:${small ? 48 : 105}mm;margin:${small ? 2 : 7}mm auto}.qr svg{display:block;width:100%;height:auto}.u{font-size:${small ? 11 : 24}px;font-weight:700;overflow-wrap:anywhere}ol{display:inline-block;text-align:left;font-size:${small ? 11 : 20}px;line-height:1.55;margin:${small ? "2mm 0 0" : "6mm 0 0"};padding-left:1.4em}</style></head><body>
    <img src="${new URL(chekataLogo, window.location.origin).href}" alt=""><h1>Book your movie seat</h1><p class="s">Scan with your phone camera</p><div class="qr">${qrSvg(url, 8, 2)}</div><div class="u">${esc(url.replace(/^https?:\/\//, ""))}</div>
    <ol><li>Choose the show</li><li>Choose your seats</li><li>Pay by M-Pesa</li><li>Paste the M-Pesa message</li><li>Get your ticket on your phone</li></ol></body></html>`;
}
export const printPoster = (width: 58 | 80 | null) => printHtml(posterHtml(width));
