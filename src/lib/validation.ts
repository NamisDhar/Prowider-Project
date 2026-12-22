import { z } from "zod";

export const serviceCodeSchema = z.enum(["SERVICE_1", "SERVICE_2", "SERVICE_3"]);
export type ServiceCodeInput = z.infer<typeof serviceCodeSchema>;

export const leadInputSchema = z.object({
  customerName: z.string().trim().min(2, "Customer name must be at least 2 characters").max(120),
  mobile: z
    .string()
    .trim()
    .regex(/^\d{10}$/, "Mobile number must be exactly 10 digits"),
  city: z.string().trim().min(2, "City must be at least 2 characters").max(80),
  serviceCode: serviceCodeSchema,
  description: z.string().trim().min(5, "Description must be at least 5 characters").max(2000),
  simulateNotificationFailure: z.boolean().optional().default(false),
});

export type LeadInput = z.infer<typeof leadInputSchema>;

export const subscribeSchema = z.object({
  providerId: z.string().trim().min(1, "providerId is required"),
  amount: z.number().positive().max(1000000).optional().default(999),
});

export const webhookPayloadSchema = z.object({
  eventId: z.string().trim().min(1, "eventId is required").max(200),
  externalPaymentId: z.string().trim().min(1, "externalPaymentId is required").max(200),
  providerId: z.string().trim().min(1, "providerId is required"),
  status: z.enum(["SUCCEEDED", "FAILED"]),
  eventType: z.string().trim().min(1).max(100).optional(),
});

export const dashboardQuerySchema = z.object({
  search: z.string().trim().optional().default(""),
  service: z.enum(["ALL", "SERVICE_1", "SERVICE_2", "SERVICE_3"]).optional().default("ALL"),
  page: z.coerce.number().int().min(1).optional().default(1),
  pageSize: z.coerce.number().int().min(1).max(50).optional().default(5),
});

export const toggleProviderSchema = z.object({
  isActive: z.boolean(),
});

export const signWebhookRequestSchema = z.object({
  payload: z.record(z.unknown()),
});
