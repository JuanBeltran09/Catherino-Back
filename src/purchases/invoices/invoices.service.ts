import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InvoiceStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import {
  CreateInvoiceDto,
  InvoiceFilterQueryDto,
  UpdateInvoiceDto,
  UpdateInvoiceStatusDto,
} from './dto/invoice.dto';

@Injectable()
export class InvoicesService {
  constructor(private readonly prisma: PrismaService) {}

  private mapInvoice<
    T extends {
      totalAmount: Prisma.Decimal;
      items: Array<{
        unitCost: Prisma.Decimal;
        subtotal: Prisma.Decimal;
        productVariant?: {
          purchasePrice: Prisma.Decimal;
          minSalePrice: Prisma.Decimal | null;
          salePrice: Prisma.Decimal | null;
        };
      }>;
    },
  >(invoice: T) {
    return {
      ...invoice,
      totalAmount: Number(invoice.totalAmount),
      items: invoice.items.map((item) => ({
        ...item,
        unitCost: Number(item.unitCost),
        subtotal: Number(item.subtotal),
        ...(item.productVariant
          ? {
              productVariant: {
                ...item.productVariant,
                purchasePrice: Number(item.productVariant.purchasePrice),
                minSalePrice:
                  item.productVariant.minSalePrice !== null
                    ? Number(item.productVariant.minSalePrice)
                    : null,
                salePrice:
                  item.productVariant.salePrice !== null
                    ? Number(item.productVariant.salePrice)
                    : null,
              },
            }
          : {}),
      })),
    };
  }

  async findAll(query: InvoiceFilterQueryDto) {
    const where: Prisma.PurchaseInvoiceWhereInput = {
      ...(query.brandId ? { brandId: query.brandId } : {}),
      ...(query.status ? { status: query.status } : {}),
    };

    if (query.startDate || query.endDate) {
      where.issueDate = {};
      if (query.startDate) {
        where.issueDate.gte = new Date(`${query.startDate}T00:00:00.000Z`);
      }
      if (query.endDate) {
        where.issueDate.lte = new Date(`${query.endDate}T23:59:59.999Z`);
      }
    }

    const invoices = await this.prisma.purchaseInvoice.findMany({
      where,
      orderBy: [{ issueDate: 'desc' }, { createdAt: 'desc' }],
      include: {
        brand: true,
        items: {
          include: {
            productVariant: {
              include: {
                product: { include: { category: true, brand: true } },
              },
            },
          },
        },
      },
    });

    return invoices.map((inv) => this.mapInvoice(inv));
  }

  async findOne(id: string) {
    const invoice = await this.prisma.purchaseInvoice.findUnique({
      where: { id },
      include: {
        brand: true,
        items: {
          include: {
            productVariant: {
              include: {
                product: { include: { category: true, brand: true } },
              },
            },
          },
        },
      },
    });
    if (!invoice) {
      throw new NotFoundException('Factura no encontrada.');
    }
    return this.mapInvoice(invoice);
  }

  async create(dto: CreateInvoiceDto) {
    const brand = await this.prisma.brand.findUnique({
      where: { id: dto.brandId },
    });
    if (!brand) {
      throw new BadRequestException('La marca de la factura no existe.');
    }

    const createdInvoice = await this.prisma.$transaction(async (tx) => {
      const invoiceItemsToCreate: Array<{
        productVariantId: string;
        quantity: number;
        unitCost: Prisma.Decimal;
        subtotal: Prisma.Decimal;
      }> = [];

      let computedTotal = 0;

      for (const item of dto.items) {
        if (!item.productId && !item.newProduct) {
          throw new BadRequestException(
            'Cada ítem de la factura debe indicar un producto existente o los datos de un producto nuevo.',
          );
        }

        let productId: string;
        const unitCostDec = new Prisma.Decimal(item.unitCost);

        if (item.newProduct) {
          if (item.newProduct.minSalePrice > item.newProduct.salePrice) {
            throw new BadRequestException(
              `En "${item.newProduct.name}", el precio mínimo no puede superar el precio de venta.`,
            );
          }

          const category = await tx.category.findUnique({
            where: { id: item.newProduct.categoryId },
          });
          if (!category) {
            throw new BadRequestException(
              `Categoría inválida para el producto "${item.newProduct.name}".`,
            );
          }

          const newProd = await tx.product.create({
            data: {
              code: item.newProduct.code?.trim() || null,
              name: item.newProduct.name.trim(),
              categoryId: item.newProduct.categoryId,
              brandId: dto.brandId, // Heredado automáticamente de la factura
              color: item.newProduct.color?.trim() || null,
              description: item.newProduct.description?.trim() || null,
              purchasePrice: unitCostDec,
              minSalePrice: new Prisma.Decimal(item.newProduct.minSalePrice),
              salePrice: new Prisma.Decimal(item.newProduct.salePrice),
            },
          });
          productId = newProd.id;
        } else {
          const existingProduct = await tx.product.findUnique({
            where: { id: item.productId },
          });
          if (!existingProduct) {
            throw new NotFoundException(
              `El producto (${item.productId}) no existe.`,
            );
          }
          const nextMin =
            item.minSalePrice ?? Number(existingProduct.minSalePrice);
          const nextSale = item.salePrice ?? Number(existingProduct.salePrice);
          if (nextMin > nextSale) {
            throw new BadRequestException(
              `En "${existingProduct.name}", el precio mínimo no puede superar el precio de venta.`,
            );
          }

          await tx.product.update({
            where: { id: existingProduct.id },
            data: {
              purchasePrice: unitCostDec,
              active: true,
              ...(item.minSalePrice !== undefined
                ? { minSalePrice: new Prisma.Decimal(item.minSalePrice) }
                : {}),
              ...(item.salePrice !== undefined
                ? { salePrice: new Prisma.Decimal(item.salePrice) }
                : {}),
            },
          });
          productId = existingProduct.id;
        }

        // Agrupar tallas repetidas dentro del mismo ítem para evitar colisión única
        const mergedSizes = new Map<string, number>();
        for (const sq of item.sizes) {
          const cleanSize = sq.size.trim();
          mergedSizes.set(
            cleanSize,
            (mergedSizes.get(cleanSize) ?? 0) + sq.quantity,
          );
        }

        for (const [cleanSize, quantity] of mergedSizes.entries()) {
          const existingSameCost = await tx.productVariant.findUnique({
            where: {
              productId_size_purchasePrice: {
                productId,
                size: cleanSize,
                purchasePrice: unitCostDec,
              },
            },
          });

          let variantId: string;

          if (existingSameCost) {
            const updatedVariant = await tx.productVariant.update({
              where: { id: existingSameCost.id },
              data: {
                stock: { increment: quantity },
                active: true,
                ...(item.minSalePrice !== undefined
                  ? { minSalePrice: new Prisma.Decimal(item.minSalePrice) }
                  : {}),
                ...(item.salePrice !== undefined
                  ? { salePrice: new Prisma.Decimal(item.salePrice) }
                  : {}),
              },
            });
            variantId = updatedVariant.id;
          } else {
            // Archivar variantes agotadas anteriores de la misma talla para mantener limpio el selector
            await tx.productVariant.updateMany({
              where: {
                productId,
                size: cleanSize,
                stock: 0,
                reservedStock: 0,
                active: true,
              },
              data: { active: false },
            });

            // Crear nueva variante/lote con el nuevo costo sin tocar stock previo de otro costo
            const createdVariant = await tx.productVariant.create({
              data: {
                productId,
                size: cleanSize,
                purchasePrice: unitCostDec,
                stock: quantity,
                reservedStock: 0,
                active: true,
                ...(item.minSalePrice !== undefined
                  ? { minSalePrice: new Prisma.Decimal(item.minSalePrice) }
                  : {}),
                ...(item.salePrice !== undefined
                  ? { salePrice: new Prisma.Decimal(item.salePrice) }
                  : {}),
              },
            });
            variantId = createdVariant.id;
          }

          const subtotalNum = Number(item.unitCost) * quantity;
          computedTotal += subtotalNum;

          invoiceItemsToCreate.push({
            productVariantId: variantId,
            quantity,
            unitCost: unitCostDec,
            subtotal: new Prisma.Decimal(subtotalNum),
          });
        }
      }

      const status = dto.status ?? InvoiceStatus.PENDIENTE;
      const finalTotal = dto.totalAmount ?? computedTotal;

      return tx.purchaseInvoice.create({
        data: {
          invoiceNumber: dto.invoiceNumber.trim(),
          brandId: dto.brandId,
          totalAmount: new Prisma.Decimal(finalTotal),
          issueDate: dto.issueDate ? new Date(dto.issueDate) : new Date(),
          dueDate: new Date(dto.dueDate),
          status,
          paidAt: status === InvoiceStatus.PAGADA ? new Date() : null,
          notes: dto.notes?.trim() || null,
          items: {
            create: invoiceItemsToCreate,
          },
        },
        include: {
          brand: true,
          items: {
            include: {
              productVariant: {
                include: {
                  product: { include: { category: true, brand: true } },
                },
              },
            },
          },
        },
      });
    }, { maxWait: 10000, timeout: 30000 });

    return this.mapInvoice(createdInvoice);
  }

  async update(id: string, dto: UpdateInvoiceDto) {
    const brand = await this.prisma.brand.findUnique({
      where: { id: dto.brandId },
    });
    if (!brand) {
      throw new BadRequestException('La marca de la factura no existe.');
    }

    const updatedInvoice = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.purchaseInvoice.findUnique({
        where: { id },
        include: {
          items: {
            include: {
              productVariant: {
                include: { product: true },
              },
            },
          },
        },
      });
      if (!existing) {
        throw new NotFoundException('Factura no encontrada.');
      }

      const oldQtyByVariant = new Map<string, number>();
      const variantLabelMap = new Map<string, string>();
      for (const oldItem of existing.items) {
        oldQtyByVariant.set(
          oldItem.productVariantId,
          (oldQtyByVariant.get(oldItem.productVariantId) ?? 0) +
            oldItem.quantity,
        );
        variantLabelMap.set(
          oldItem.productVariantId,
          `${oldItem.productVariant.product.name} (Talla ${oldItem.productVariant.size})`,
        );
      }

      const newQtyByVariant = new Map<string, number>();
      const newItemsToCreate: Array<{
        productVariantId: string;
        quantity: number;
        unitCost: Prisma.Decimal;
        subtotal: Prisma.Decimal;
      }> = [];
      let computedTotal = 0;

      for (const item of dto.items) {
        if (!item.productId && !item.newProduct) {
          throw new BadRequestException(
            'Cada ítem de la factura debe indicar un producto existente o los datos de un producto nuevo.',
          );
        }

        let productId: string;
        const unitCostDec = new Prisma.Decimal(item.unitCost);

        if (item.newProduct) {
          if (item.newProduct.minSalePrice > item.newProduct.salePrice) {
            throw new BadRequestException(
              `En "${item.newProduct.name}", el precio mínimo no puede superar el precio de venta.`,
            );
          }

          const category = await tx.category.findUnique({
            where: { id: item.newProduct.categoryId },
          });
          if (!category) {
            throw new BadRequestException(
              `Categoría inválida para el producto "${item.newProduct.name}".`,
            );
          }

          const newProd = await tx.product.create({
            data: {
              code: item.newProduct.code?.trim() || null,
              name: item.newProduct.name.trim(),
              categoryId: item.newProduct.categoryId,
              brandId: dto.brandId,
              color: item.newProduct.color?.trim() || null,
              description: item.newProduct.description?.trim() || null,
              purchasePrice: unitCostDec,
              minSalePrice: new Prisma.Decimal(item.newProduct.minSalePrice),
              salePrice: new Prisma.Decimal(item.newProduct.salePrice),
            },
          });
          productId = newProd.id;
        } else {
          const existingProduct = await tx.product.findUnique({
            where: { id: item.productId },
          });
          if (!existingProduct) {
            throw new NotFoundException(
              `El producto (${item.productId}) no existe.`,
            );
          }
          const nextMin =
            item.minSalePrice ?? Number(existingProduct.minSalePrice);
          const nextSale = item.salePrice ?? Number(existingProduct.salePrice);
          if (nextMin > nextSale) {
            throw new BadRequestException(
              `En "${existingProduct.name}", el precio mínimo no puede superar el precio de venta.`,
            );
          }

          await tx.product.update({
            where: { id: existingProduct.id },
            data: {
              purchasePrice: unitCostDec,
              active: true,
              ...(item.minSalePrice !== undefined
                ? { minSalePrice: new Prisma.Decimal(item.minSalePrice) }
                : {}),
              ...(item.salePrice !== undefined
                ? { salePrice: new Prisma.Decimal(item.salePrice) }
                : {}),
            },
          });
          productId = existingProduct.id;
        }

        const mergedSizes = new Map<string, number>();
        for (const sq of item.sizes) {
          const cleanSize = sq.size.trim();
          mergedSizes.set(
            cleanSize,
            (mergedSizes.get(cleanSize) ?? 0) + sq.quantity,
          );
        }

        for (const [cleanSize, quantity] of mergedSizes.entries()) {
          const existingSameCost = await tx.productVariant.findUnique({
            where: {
              productId_size_purchasePrice: {
                productId,
                size: cleanSize,
                purchasePrice: unitCostDec,
              },
            },
          });

          let variantId: string;
          if (existingSameCost) {
            variantId = existingSameCost.id;
            if (item.minSalePrice !== undefined || item.salePrice !== undefined) {
              await tx.productVariant.update({
                where: { id: variantId },
                data: {
                  active: true,
                  ...(item.minSalePrice !== undefined
                    ? { minSalePrice: new Prisma.Decimal(item.minSalePrice) }
                    : {}),
                  ...(item.salePrice !== undefined
                    ? { salePrice: new Prisma.Decimal(item.salePrice) }
                    : {}),
                },
              });
            }
          } else {
            await tx.productVariant.updateMany({
              where: {
                productId,
                size: cleanSize,
                stock: 0,
                reservedStock: 0,
                active: true,
              },
              data: { active: false },
            });

            const createdVariant = await tx.productVariant.create({
              data: {
                productId,
                size: cleanSize,
                purchasePrice: unitCostDec,
                stock: 0,
                reservedStock: 0,
                active: true,
                ...(item.minSalePrice !== undefined
                  ? { minSalePrice: new Prisma.Decimal(item.minSalePrice) }
                  : {}),
                ...(item.salePrice !== undefined
                  ? { salePrice: new Prisma.Decimal(item.salePrice) }
                  : {}),
              },
            });
            variantId = createdVariant.id;
          }

          newQtyByVariant.set(
            variantId,
            (newQtyByVariant.get(variantId) ?? 0) + quantity,
          );

          const subtotalNum = Number(item.unitCost) * quantity;
          computedTotal += subtotalNum;

          newItemsToCreate.push({
            productVariantId: variantId,
            quantity,
            unitCost: unitCostDec,
            subtotal: new Prisma.Decimal(subtotalNum),
          });
        }
      }

      // Reconciliar deltas netos de stock atómicamente
      const allVariantIds = new Set([
        ...oldQtyByVariant.keys(),
        ...newQtyByVariant.keys(),
      ]);

      for (const variantId of allVariantIds) {
        const oldQty = oldQtyByVariant.get(variantId) ?? 0;
        const newQty = newQtyByVariant.get(variantId) ?? 0;
        const delta = newQty - oldQty;

        if (delta > 0) {
          await tx.productVariant.update({
            where: { id: variantId },
            data: { stock: { increment: delta }, active: true },
          });
        } else if (delta < 0) {
          const toRemove = Math.abs(delta);
          const decremented = await tx.productVariant.updateMany({
            where: { id: variantId, stock: { gte: toRemove } },
            data: { stock: { decrement: toRemove } },
          });
          if (decremented.count === 0) {
            const label = variantLabelMap.get(variantId) ?? variantId;
            throw new ConflictException(
              `No se puede reducir o quitar "${label}" porque parte de ese lote ya fue vendido o apartado.`,
            );
          }
        }
      }

      await tx.purchaseInvoiceItem.deleteMany({
        where: { invoiceId: id },
      });

      const nextStatus = dto.status ?? existing.status;
      const nextPaidAt =
        nextStatus === InvoiceStatus.PAGADA
          ? (existing.paidAt ?? new Date())
          : null;
      const finalTotal = dto.totalAmount ?? computedTotal;

      return tx.purchaseInvoice.update({
        where: { id },
        data: {
          invoiceNumber: dto.invoiceNumber.trim(),
          brandId: dto.brandId,
          totalAmount: new Prisma.Decimal(finalTotal),
          issueDate: dto.issueDate
            ? new Date(dto.issueDate)
            : existing.issueDate,
          dueDate: new Date(dto.dueDate),
          status: nextStatus,
          paidAt: nextPaidAt,
          notes: dto.notes?.trim() || null,
          items: {
            create: newItemsToCreate,
          },
        },
        include: {
          brand: true,
          items: {
            include: {
              productVariant: {
                include: {
                  product: { include: { category: true, brand: true } },
                },
              },
            },
          },
        },
      });
    }, { maxWait: 10000, timeout: 30000 });

    return this.mapInvoice(updatedInvoice);
  }

  async updateStatus(id: string, dto: UpdateInvoiceStatusDto) {
    const existing = await this.prisma.purchaseInvoice.findUnique({
      where: { id },
    });
    if (!existing) {
      throw new NotFoundException('Factura no encontrada.');
    }

    const updated = await this.prisma.purchaseInvoice.update({
      where: { id },
      data: {
        status: dto.status,
        paidAt: dto.status === InvoiceStatus.PAGADA ? new Date() : null,
      },
      include: {
        brand: true,
        items: {
          include: {
            productVariant: {
              include: {
                product: { include: { category: true, brand: true } },
              },
            },
          },
        },
      },
    });

    return this.mapInvoice(updated);
  }
}
