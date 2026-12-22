import { PrismaClient, ServiceCode } from "@prisma/client";

const prisma = new PrismaClient();

const SERVICES: Array<{ code: ServiceCode; name: string }> = [
  { code: ServiceCode.SERVICE_1, name: "Service 1" },
  { code: ServiceCode.SERVICE_2, name: "Service 2" },
  { code: ServiceCode.SERVICE_3, name: "Service 3" },
];

const PROVIDERS: Array<{
  name: string;
  email: string;
  services: ServiceCode[];
}> = [
  { name: "Provider 1", email: "provider1@prowider.local", services: [ServiceCode.SERVICE_1, ServiceCode.SERVICE_3] },
  { name: "Provider 2", email: "provider2@prowider.local", services: [ServiceCode.SERVICE_1, ServiceCode.SERVICE_3] },
  { name: "Provider 3", email: "provider3@prowider.local", services: [ServiceCode.SERVICE_1, ServiceCode.SERVICE_3] },
  { name: "Provider 4", email: "provider4@prowider.local", services: [ServiceCode.SERVICE_1, ServiceCode.SERVICE_3] },
  { name: "Provider 5", email: "provider5@prowider.local", services: [ServiceCode.SERVICE_2, ServiceCode.SERVICE_3] },
  { name: "Provider 6", email: "provider6@prowider.local", services: [ServiceCode.SERVICE_2, ServiceCode.SERVICE_3] },
  { name: "Provider 7", email: "provider7@prowider.local", services: [ServiceCode.SERVICE_2, ServiceCode.SERVICE_3] },
  { name: "Provider 8", email: "provider8@prowider.local", services: [ServiceCode.SERVICE_2, ServiceCode.SERVICE_3] },
];

const ROTATION_POOLS = ["SERVICE_1_POOL", "SERVICE_2_POOL", "SERVICE_3_POOL"];

async function main() {
  console.log("Seeding Prowider database...");

  // 1. Seed Services idempotently
  const serviceMap = new Map<ServiceCode, string>();
  for (const svc of SERVICES) {
    const record = await prisma.service.upsert({
      where: { code: svc.code },
      update: { name: svc.name },
      create: { code: svc.code, name: svc.name },
    });
    serviceMap.set(svc.code, record.id);
  }

  // 2. Seed Providers and their Service mappings idempotently
  for (const prov of PROVIDERS) {
    const provider = await prisma.provider.upsert({
      where: { name: prov.name },
      update: {
        email: prov.email,
      },
      create: {
        name: prov.name,
        email: prov.email,
        isActive: true,
        monthlyQuota: 10,
        leadsReceivedThisMonth: 0,
        subscriptionActive: true,
      },
    });

    for (const serviceCode of prov.services) {
      const serviceId = serviceMap.get(serviceCode);
      if (!serviceId) {
        throw new Error(`Missing seeded service ID for ${serviceCode}`);
      }
      await prisma.providerService.upsert({
        where: {
          providerId_serviceId: {
            providerId: provider.id,
            serviceId,
          },
        },
        update: {},
        create: {
          providerId: provider.id,
          serviceId,
        },
      });
    }
  }

  // 3. Seed RotationState records idempotently (preserve existing cursors on re-seed)
  for (const poolKey of ROTATION_POOLS) {
    await prisma.rotationState.upsert({
      where: { poolKey },
      update: {},
      create: {
        poolKey,
        cursorIndex: 0,
        lastProviderId: null,
      },
    });
  }

  console.log("Seed completed: 3 services, 8 providers, and 3 rotation pools ready.");
}

main()
  .catch((error) => {
    console.error("Seed failed:", error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
