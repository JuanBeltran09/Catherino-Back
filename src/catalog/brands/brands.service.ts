import {
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { CreateBrandDto, UpdateBrandDto } from './dto/brand.dto';

@Injectable()
export class BrandsService {
  constructor(private readonly prisma: PrismaService) {}

  findAll(includeInactive = false) {
    return this.prisma.brand.findMany({
      where: includeInactive ? undefined : { active: true },
      orderBy: { name: 'asc' },
      include: {
        _count: { select: { products: true, invoices: true } },
      },
    });
  }

  async create(dto: CreateBrandDto) {
    const cleanName = dto.name.trim();
    return this.prisma.brand.create({
      data: {
        name: cleanName,
        contactInfo: dto.contactInfo?.trim() || null,
      },
    });
  }

  async update(id: string, dto: UpdateBrandDto) {
    const existing = await this.prisma.brand.findUnique({ where: { id } });
    if (!existing) {
      throw new NotFoundException('Marca no encontrada.');
    }

    return this.prisma.brand.update({
      where: { id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.contactInfo !== undefined
          ? { contactInfo: dto.contactInfo?.trim() || null }
          : {}),
        ...(dto.active !== undefined ? { active: dto.active } : {}),
      },
    });
  }

  async remove(id: string) {
    const brand = await this.prisma.brand.findUnique({
      where: { id },
      include: {
        _count: { select: { products: true, invoices: true } },
      },
    });
    if (!brand) {
      throw new NotFoundException('Marca no encontrada.');
    }

    if (brand._count.products > 0 || brand._count.invoices > 0) {
      return this.prisma.brand.update({
        where: { id },
        data: { active: false },
      });
    }

    return this.prisma.brand.delete({ where: { id } });
  }
}
