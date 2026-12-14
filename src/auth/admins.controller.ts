import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AdminsService } from './admins.service';
import { AuthenticatedAdmin, CurrentAdmin } from './current-admin.decorator';
import { CreateAdminDto, UpdateAdminDto } from './dto/admin.dto';

@ApiTags('Admins')
@ApiBearerAuth()
@Controller('admins')
export class AdminsController {
  constructor(private readonly adminsService: AdminsService) {}

  @Get()
  findAll() {
    return this.adminsService.findAll();
  }

  @Post()
  create(@Body() dto: CreateAdminDto) {
    return this.adminsService.create(dto);
  }

  @Post(':id/reinvite')
  reinvite(@Param('id') id: string) {
    return this.adminsService.reinvite(id);
  }

  @Patch(':id')
  update(
    @Param('id') id: string,
    @Body() dto: UpdateAdminDto,
    @CurrentAdmin() currentAdmin: AuthenticatedAdmin,
  ) {
    return this.adminsService.update(id, dto, currentAdmin.id);
  }

  @Delete(':id')
  remove(
    @Param('id') id: string,
    @CurrentAdmin() currentAdmin: AuthenticatedAdmin,
  ) {
    return this.adminsService.remove(id, currentAdmin.id);
  }
}
