import { z } from "zod";

const uuid = z.string().uuid();
const emptyOr = <T extends z.ZodType>(s: T) => z.union([z.literal(""), s]);
const text = (max: number) => z.string().trim().max(max).optional().or(z.literal(""));
const dateStr = z.string().min(8, "Date requise");
const optDate = z.string().optional().or(z.literal(""));

import { linesSchema } from "@/core/documents/line-schema";
import { FNE_PAYMENT_VALUES, FNE_TEMPLATE_VALUES } from "./fne/schemas";
export { lineSchema, linesSchema, type LineInput, type LineOutput } from "@/core/documents/line-schema";

export const quoteSchema = z.object({
  kind: z.enum(["QUOTE", "PROFORMA"]).default("QUOTE"),
  customerId: uuid,
  opportunityId: emptyOr(uuid).optional(),
  issueDate: dateStr,
  validUntil: optDate,
  notes: text(3000),
  terms: text(3000),
  lines: linesSchema,
});
export type QuoteInput = z.input<typeof quoteSchema>;
export const updateQuoteSchema = quoteSchema.extend({ id: uuid });
export const quoteStatusSchema = z.object({ id: uuid, status: z.enum(["SENT", "ACCEPTED", "REJECTED", "DRAFT"]) });

export const orderSchema = z.object({
  customerId: uuid,
  orderDate: dateStr,
  expectedDelivery: optDate,
  /** N° du bon de commande du client et, le cas échéant, de son bon de commande global (marché cadre). */
  customerRef: text(60),
  customerGlobalRef: text(60),
  warehouseId: emptyOr(uuid).optional(),
  notes: text(3000),
  lines: linesSchema,
});
export type OrderInput = z.input<typeof orderSchema>;
export const updateOrderSchema = orderSchema.extend({ id: uuid });

export const deliverySchema = z.object({
  orderId: uuid,
  warehouseId: emptyOr(uuid).optional(),
  deliveryDate: dateStr,
  notes: text(1000),
  lines: z.array(z.object({ orderLineId: uuid, quantity: z.coerce.number().min(0).max(1e9) })).min(1),
});

export const invoiceSchema = z.object({
  customerId: uuid,
  issueDate: dateStr,
  dueDate: optDate,
  /** Suivi : n° du bon de commande du client, date de réception de la facture par le client, période facturée (mois AAAA-MM). */
  customerOrderRef: text(60),
  receivedDate: optDate,
  servicePeriod: z.string().trim().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Période invalide (mois attendu)").optional().or(z.literal("")),
  notes: text(3000),
  terms: text(3000),
  costCenterId: emptyOr(uuid).optional(),
  branchId: emptyOr(uuid).optional(),
  projectId: emptyOr(uuid).optional(),
  lines: linesSchema,
});
export type InvoiceInput = z.input<typeof invoiceSchema>;
export const updateInvoiceSchema = invoiceSchema.extend({ id: uuid });
/** Informations de suivi d'une facture déjà émise (rapport « Suivi des factures ») : ni montant, ni client, ni date d'émission. */
export const invoiceTrackingSchema = invoiceSchema.pick({ customerOrderRef: true, receivedDate: true, servicePeriod: true }).extend({
  id: uuid,
  customerGlobalRef: text(60),
  /**
   * Détail des lignes (facultatif). Désignation, unité et quantité commandée se corrigent toujours ; quantités et prix ne se
   * changent que sur une facture reprise (registre FNE, soldes d'ouverture), à total HT inchangé.
   */
  lines: z.array(z.object({
    id: emptyOr(uuid).optional(),
    description: z.string().trim().min(1, "Désignation requise").max(500),
    unit: z.string().trim().max(20).optional().or(z.literal("")),
    orderedQty: z.union([z.literal(""), z.null(), z.coerce.number().min(0).max(1e9)]).optional(),
    quantity: z.coerce.number().min(0).max(1e9),
    unitPrice: z.coerce.number().min(0).max(1e12),
  })).min(1).max(200).optional(),
});
export const issueInvoiceSchema = z.object({
  id: uuid, installments: z.coerce.number().int().min(1).max(24).default(1), allowOverLimit: z.boolean().default(false),
  // certification FNE à l'émission (si activée) : type de client et mode de paiement déclarés à la DGI
  fneTemplate: z.enum(FNE_TEMPLATE_VALUES).optional(), fnePaymentMethod: z.enum(FNE_PAYMENT_VALUES).optional(),
});

export const PAYMENT_METHODS = [
  { value: "CASH", label: "Espèces" }, { value: "BANK_TRANSFER", label: "Virement" }, { value: "CHEQUE", label: "Chèque" },
  { value: "MOBILE_MONEY", label: "Mobile money" }, { value: "CARD", label: "Carte" }, { value: "OTHER", label: "Autre" },
] as const;
export const paymentSchema = z.object({
  invoiceId: uuid,
  amount: z.coerce.number().positive("Montant > 0").max(1e13),
  method: z.enum(["CASH", "BANK_TRANSFER", "CHEQUE", "MOBILE_MONEY", "CARD", "OTHER"]),
  date: dateStr,
  reference: text(100),
  accountId: emptyOr(uuid).optional(),
  notes: text(500),
});
/** « Marquer comme payées » : solde de plusieurs factures d'un coup (factures anciennes déjà réglées, reprises du registre FNE…). */
export const markPaidSchema = z.object({
  ids: z.array(uuid).min(1, "Sélectionnez au moins une facture").max(200, "200 factures au plus à la fois"),
  method: paymentSchema.shape.method,
  date: dateStr,
  reference: text(100),
  accountId: emptyOr(uuid).optional(),
});
/** Solde antérieur d'un client : dette ancienne dont on ne connaît que le montant restant dû. */
export const openingBalanceSchema = z.object({
  customerId: uuid,
  amount: z.coerce.number().positive("Montant > 0").max(1e13),
  date: dateStr,
  dueDate: optDate,
  reference: text(40),
  notes: text(500),
});
export type OpeningBalanceInput = z.input<typeof openingBalanceSchema>;

/** Règlement groupé : un versement du client réparti sur plusieurs de ses factures (le montant reçu doit être entièrement réparti). */
export const groupedPaymentSchema = z.object({
  customerId: uuid,
  received: z.coerce.number().positive("Montant reçu > 0").max(1e13),
  method: paymentSchema.shape.method,
  date: dateStr,
  reference: text(100),
  accountId: emptyOr(uuid).optional(),
  notes: text(500),
  allocations: z.array(z.object({ invoiceId: uuid, amount: z.coerce.number().positive("Montant > 0").max(1e13) })).min(1, "Affectez le règlement à au moins une facture.").max(500),
});
export type GroupedPaymentInput = z.input<typeof groupedPaymentSchema>;
export const idSchema = z.object({ id: uuid });

export const creditNoteSchema = z.object({
  invoiceId: uuid,
  reason: z.string().trim().min(3, "Motif requis").max(500),
  restock: z.boolean().default(false),
  lines: z.array(z.object({ invoiceLineId: uuid, quantity: z.coerce.number().min(0).max(1e9) })).min(1),
});

export const reminderSchema = z.object({ invoiceId: uuid, channel: z.enum(["EMAIL", "PHONE", "MANUAL"]), note: text(500) });

export const sendDocumentSchema = z.object({
  id: uuid,
  to: z.string().trim().email("Adresse e-mail invalide").max(200),
  subject: z.string().trim().min(3, "Objet requis").max(200),
  message: z.string().trim().min(1, "Message requis").max(4000),
  attachPdf: z.boolean().default(true),
});
export const shareLinkSchema = z.object({ id: uuid });
