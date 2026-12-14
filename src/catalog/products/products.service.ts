import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import {
  CreateProductDto,
  ProductFilterQueryDto,
  UpdateProductDto,
  UpdateVariantStockDto,
} from './dto/product.dto';

@Injectable()
export class ProductsService {
  constructor(private readonly prisma: PrismaService) {}

  private mapProduct<
    T extends {
      purchasePrice: Prisma.Decimal;
      minSalePrice: Prisma.Decimal;
      salePrice: Prisma.Decimal;
      variants: Array<{
        purchasePrice: Prisma.Decimal;
        minSalePrice: Prisma.Decimal | null;
        salePrice: Prisma.Decimal | null;
        stock: number;
        reservedStock: number;
      }>;
    },
  >(product: T) {
    const purchasePrice = Number(product.purchasePrice);
    const minSalePrice = Number(product.minSalePrice);
    const salePrice = Number(product.salePrice);

    const mappedVariants = product.variants.map((v) => ({
      ...v,
      purchasePrice: Number(v.purchasePrice),
      minSalePrice: v.minSalePrice !== null ? Number(v.minSalePrice) : null,
      salePrice: v.salePrice !== null ? Number(v.salePrice) : null,
      effectiveMinSalePrice:
        v.minSalePrice !== null ? Number(v.minSalePrice) : minSalePrice,
      effectiveSalePrice:
        v.salePrice !== null ? Number(v.salePrice) : salePrice,
    }));

    const totalStock = mappedVariants.reduce((sum, v) => sum + v.stock, 0);
    const totalReservedStock = mappedVariants.reduce(
      (sum, v) => sum + v.reservedStock,
      0,
    );

    return {
      ...product,
      purchasePrice,
      minSalePrice,
      salePrice,
      variants: mappedVariants,
      totalStock,
      totalReservedStock,
    };
  }

  async findAll(query: ProductFilterQueryDto) {
    const includeInactive = query.includeInactive === 'true';
    const andFilters: Prisma.ProductWhereInput[] = [];

    if (query.size) {
      andFilters.push({
        variants: {
          some: {
            size: query.size.trim(),
            ...(includeInactive ? {} : { active: true }),
            ...(query.stockStatus === 'in_stock' ? { stock: { gt: 0 } } : {}),
          },
        },
      });
    }

    if (query.stockStatus === 'in_stock') {
      andFilters.push({
        variants: {
          some: {
            active: true,
            stock: { gt: 0 },
          },
        },
      });
    } else if (query.stockStatus === 'out_of_stock') {
      andFilters.push({
        NOT: {
          variants: {
            some: {
              active: true,
              stock: { gt: 0 },
            },
          },
        },
      });
    }

    const where: Prisma.ProductWhereInput = {
      ...(includeInactive ? {} : { active: true }),
      ...(query.brandId ? { brandId: query.brandId } : {}),
      ...(query.categoryId ? { categoryId: query.categoryId } : {}),
      ...(query.search
        ? {
            OR: [
              { name: { contains: query.search.trim(), mode: 'insensitive' } },
              { code: { contains: query.search.trim(), mode: 'insensitive' } },
              { color: { contains: query.search.trim(), mode: 'insensitive' } },
            ],
          }
        : {}),
      ...(andFilters.length > 0 ? { AND: andFilters } : {}),
    };

    const products = await this.prisma.product.findMany({
      where,
      orderBy: [{ name: 'asc' }],
      include: {
        brand: true,
        category: true,
        variants: {
          where: includeInactive
            ? undefined
            : {
                active: true,
                OR: [{ stock: { gt: 0 } }, { reservedStock: { gt: 0 } }],
              },
          orderBy: [{ size: 'asc' }, { purchasePrice: 'asc' }],
        },
      },
    });

    const mapped = products.map((p) => this.mapProduct(p));
    if (query.lowStockOnly === 'true') {
      return query.stockStatus === 'in_stock'
        ? mapped.filter((p) => p.totalStock > 0 && p.totalStock <= 10)
        : mapped.filter((p) => p.totalStock <= 10);
    }
    return mapped;
  }

  async findOne(id: string) {
    const product = await this.prisma.product.findUnique({
      where: { id },
      include: {
        brand: true,
        category: true,
        variants: {
          orderBy: [{ active: 'desc' }, { size: 'asc' }, { purchasePrice: 'asc' }],
        },
      },
    });
    if (!product) {
      throw new NotFoundException('Producto no encontrado.');
    }
    return this.mapProduct(product);
  }

  async create(dto: CreateProductDto) {
    if (dto.minSalePrice > dto.salePrice) {
      throw new BadRequestException(
        'El precio mínimo no puede ser mayor que el precio de venta.',
      );
    }

    const [brand, category] = await Promise.all([
      this.prisma.brand.findUnique({ where: { id: dto.brandId } }),
      this.prisma.category.findUnique({ where: { id: dto.categoryId } }),
    ]);

    if (!brand) throw new BadRequestException('La marca seleccionada no existe.');
    if (!category)
      throw new BadRequestException('La categoría seleccionada no existe.');

    const created = await this.prisma.product.create({
      data: {
        code: dto.code?.trim() || null,
        name: dto.name.trim(),
        description: dto.description?.trim() || null,
        color: dto.color?.trim() || null,
        purchasePrice: new Prisma.Decimal(dto.purchasePrice),
        minSalePrice: new Prisma.Decimal(dto.minSalePrice),
        salePrice: new Prisma.Decimal(dto.salePrice),
        categoryId: dto.categoryId,
        brandId: dto.brandId,
        variants: {
          create: dto.variants.map((v) => ({
            size: v.size.trim(),
            stock: v.stock,
            purchasePrice: new Prisma.Decimal(
              v.purchasePrice ?? dto.purchasePrice,
            ),
            minSalePrice:
              v.minSalePrice !== undefined
                ? new Prisma.Decimal(v.minSalePrice)
                : null,
            salePrice:
              v.salePrice !== undefined ? new Prisma.Decimal(v.salePrice) : null,
            sku: v.sku?.trim() || null,
          })),
        },
      },
      include: {
        brand: true,
        category: true,
        variants: { orderBy: [{ size: 'asc' }, { purchasePrice: 'asc' }] },
      },
    });

    return this.mapProduct(created);
  }

  async update(id: string, dto: UpdateProductDto) {
    const existing = await this.prisma.product.findUnique({
      where: { id },
      include: { variants: true },
    });
    if (!existing) {
      throw new NotFoundException('Producto no encontrado.');
    }

    const nextMin = dto.minSalePrice ?? Number(existing.minSalePrice);
    const nextSale = dto.salePrice ?? Number(existing.salePrice);
    if (nextMin > nextSale) {
      throw new BadRequestException(
        'El precio mínimo no puede ser mayor que el precio de venta.',
      );
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      await tx.product.update({
        where: { id },
        data: {
          ...(dto.code !== undefined ? { code: dto.code?.trim() || null } : {}),
          ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
          ...(dto.description !== undefined
            ? { description: dto.description?.trim() || null }
            : {}),
          ...(dto.color !== undefined
            ? { color: dto.color?.trim() || null }
            : {}),
          ...(dto.purchasePrice !== undefined
            ? { purchasePrice: new Prisma.Decimal(dto.purchasePrice) }
            : {}),
          ...(dto.minSalePrice !== undefined
            ? { minSalePrice: new Prisma.Decimal(dto.minSalePrice) }
            : {}),
          ...(dto.salePrice !== undefined
            ? { salePrice: new Prisma.Decimal(dto.salePrice) }
            : {}),
          ...(dto.categoryId !== undefined ? { categoryId: dto.categoryId } : {}),
          ...(dto.brandId !== undefined ? { brandId: dto.brandId } : {}),
          ...(dto.active !== undefined ? { active: dto.active } : {}),
        },
      });

      if (dto.variants && dto.variants.length > 0) {
        const basePurchasePrice =
          dto.purchasePrice ?? Number(existing.purchasePrice);

        for (const v of dto.variants) {
          const size = v.size.trim();
          const variantCost = new Prisma.Decimal(
            v.purchasePrice ?? basePurchasePrice,
          );
          await tx.productVariant.upsert({
            where: {
              productId_size_purchasePrice: {
                productId: id,
                size,
                purchasePrice: variantCost,
              },
            },
            update: {
              stock: v.stock,
              active: true,
              ...(v.minSalePrice !== undefined
                ? { minSalePrice: new Prisma.Decimal(v.minSalePrice) }
                : {}),
              ...(v.salePrice !== undefined
                ? { salePrice: new Prisma.Decimal(v.salePrice) }
                : {}),
              ...(v.sku !== undefined ? { sku: v.sku?.trim() || null } : {}),
            },
            create: {
              productId: id,
              size,
              purchasePrice: variantCost,
              stock: v.stock,
              minSalePrice:
                v.minSalePrice !== undefined
                  ? new Prisma.Decimal(v.minSalePrice)
                  : null,
              salePrice:
                v.salePrice !== undefined
                  ? new Prisma.Decimal(v.salePrice)
                  : null,
              sku: v.sku?.trim() || null,
            },
          });
        }
      }

      return tx.product.findUniqueOrThrow({
        where: { id },
        include: {
          brand: true,
          category: true,
          variants: {
            where: { active: true },
            orderBy: [{ size: 'asc' }, { purchasePrice: 'asc' }],
          },
        },
      });
    });

    return this.mapProduct(updated);
  }

  async updateVariantStock(variantId: string, dto: UpdateVariantStockDto) {
    const existing = await this.prisma.productVariant.findUnique({
      where: { id: variantId },
      include: {
        _count: {
          select: { saleItems: true, invoiceItems: true, layawayItems: true },
        },
      },
    });
    if (!existing) {
      throw new NotFoundException('Variante no encontrada.');
    }

    // Si el stock llega a 0 y no hay unidades apartadas, eliminar o archivar automáticamente
    if (dto.stock === 0 && existing.reservedStock === 0) {
      const hasHistory =
        existing._count.saleItems > 0 ||
        existing._count.invoiceItems > 0 ||
        existing._count.layawayItems > 0;

      if (!hasHistory) {
        await this.prisma.productVariant.delete({ where: { id: variantId } });
        return { id: variantId, deleted: true, stock: 0 };
      }

      const archived = await this.prisma.productVariant.update({
        where: { id: variantId },
        data: { stock: 0, active: false },
      });
      return {
        ...archived,
        purchasePrice: Number(archived.purchasePrice),
        minSalePrice:
          archived.minSalePrice !== null ? Number(archived.minSalePrice) : null,
        salePrice: archived.salePrice !== null ? Number(archived.salePrice) : null,
      };
    }

    const updated = await this.prisma.productVariant.update({
      where: { id: variantId },
      data: { stock: dto.stock, active: true },
    });

    return {
      ...updated,
      purchasePrice: Number(updated.purchasePrice),
      minSalePrice:
        updated.minSalePrice !== null ? Number(updated.minSalePrice) : null,
      salePrice: updated.salePrice !== null ? Number(updated.salePrice) : null,
    };
  }

  async removeVariant(variantId: string) {
    const variant = await this.prisma.productVariant.findUnique({
      where: { id: variantId },
      include: {
        _count: {
          select: { saleItems: true, invoiceItems: true, layawayItems: true },
        },
      },
    });
    if (!variant) {
      throw new NotFoundException('Variante no encontrada.');
    }
    if (variant.reservedStock > 0) {
      throw new ConflictException(
        'No se puede eliminar esta talla/lote porque tiene prendas apartadas.',
      );
    }

    const hasHistory =
      variant._count.saleItems > 0 ||
      variant._count.invoiceItems > 0 ||
      variant._count.layawayItems > 0;

    if (hasHistory) {
      return this.prisma.productVariant.update({
        where: { id: variantId },
        data: { active: false, stock: 0 },
      });
    }

    return this.prisma.productVariant.delete({ where: { id: variantId } });
  }

  async remove(id: string) {
    const product = await this.prisma.product.findUnique({
      where: { id },
      include: {
        variants: {
          include: {
            _count: {
              select: {
                saleItems: true,
                invoiceItems: true,
                layawayItems: true,
              },
            },
          },
        },
      },
    });
    if (!product) {
      throw new NotFoundException('Producto no encontrado.');
    }

    const hasReserved = product.variants.some((v) => v.reservedStock > 0);
    if (hasReserved) {
      throw new ConflictException(
        'No se puede eliminar el producto mientras tenga unidades en apartados activos.',
      );
    }

    const hasHistory = product.variants.some(
      (v) =>
        v._count.saleItems > 0 ||
        v._count.invoiceItems > 0 ||
        v._count.layawayItems > 0,
    );

    if (hasHistory) {
      return this.prisma.$transaction(async (tx) => {
        await tx.productVariant.updateMany({
          where: { productId: id },
          data: { active: false, stock: 0 },
        });
        return tx.product.update({
          where: { id },
          data: { active: false },
        });
      });
    }

    return this.prisma.product.delete({ where: { id } });
  }
}
