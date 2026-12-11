import { PrismaClient, RecurrenceFrequency } from '@prisma/client';

const prisma = new PrismaClient();

const DEFAULT_CATEGORIES: Array<{ name: string; defaultSizes: string[] }> = [
  { name: 'Camisas', defaultSizes: ['XS', 'S', 'M', 'L', 'XL', 'XXL', 'XXXL'] },
  { name: 'Camisas Polo', defaultSizes: ['XS', 'S', 'M', 'L', 'XL', 'XXL', 'XXXL'] },
  { name: 'Trajes', defaultSizes: ['34', '36', '38', '40', '42', '44', '46'] },
  { name: 'Pantalones', defaultSizes: ['28', '30', '32', '34', '36', '38', '40', '44'] },
  { name: 'Chaquetas', defaultSizes: ['S', 'M', 'L', 'XL', 'XXL', '34', '36', '38', '40', '42'] },
  { name: 'Boxer', defaultSizes: ['S', 'M', 'L', 'XL'] },
  { name: 'Interiores Clásicos', defaultSizes: ['30', '32', '34', '36', '38'] },
  { name: 'Medias', defaultSizes: ['Única', '35-38', '39-42', '43-45'] },
];

const DEFAULT_BRANDS: Array<{ name: string; contactInfo: string }> = [
  { name: 'Naga', contactInfo: 'Proveedor Naga' },
  { name: 'Concorde', contactInfo: 'Proveedor Concorde' },
  { name: 'Patprimo', contactInfo: 'Proveedor Patprimo' },
];

const DEFAULT_RECURRING_EXPENSES: Array<{
  name: string;
  category: string;
  estimatedAmount: number;
  frequency: RecurrenceFrequency;
  dueDay: number;
}> = [
  { name: 'Arriendo', category: 'Arriendo', estimatedAmount: 1500000, frequency: RecurrenceFrequency.MENSUAL, dueDay: 5 },
  { name: 'Agua', category: 'Servicios Públicos', estimatedAmount: 90000, frequency: RecurrenceFrequency.MENSUAL, dueDay: 15 },
  { name: 'Luz', category: 'Servicios Públicos', estimatedAmount: 180000, frequency: RecurrenceFrequency.MENSUAL, dueDay: 15 },
  { name: 'Internet', category: 'Servicios Públicos', estimatedAmount: 100000, frequency: RecurrenceFrequency.MENSUAL, dueDay: 20 },
];

async function main() {
  for (const cat of DEFAULT_CATEGORIES) {
    await prisma.category.upsert({
      where: { name: cat.name },
      update: { defaultSizes: cat.defaultSizes, active: true },
      create: { name: cat.name, defaultSizes: cat.defaultSizes, active: true },
    });
  }

  for (const brand of DEFAULT_BRANDS) {
    await prisma.brand.upsert({
      where: { name: brand.name },
      update: { active: true },
      create: { name: brand.name, contactInfo: brand.contactInfo, active: true },
    });
  }

  for (const tpl of DEFAULT_RECURRING_EXPENSES) {
    const existing = await prisma.recurringExpenseTemplate.findFirst({
      where: { name: tpl.name },
    });
    if (!existing) {
      await prisma.recurringExpenseTemplate.create({
        data: tpl,
      });
    }
  }

  console.log('Seed inicial de Catherino completado correctamente.');
}

main()
  .catch((error) => {
    console.error('Error ejecutando seed:', error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
