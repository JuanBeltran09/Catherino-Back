import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { DateRangeQueryDto } from '../../common/dto/date-range.dto';
import { CashTransfersService } from './cash-transfers.service';
import { CreateCashTransferDto } from './dto/cash-transfer.dto';

@ApiTags('Finance Transfers')
@Controller('finance/transfers')
export class CashTransfersController {
  constructor(private readonly transfersService: CashTransfersService) {}

  @Get()
  findAll(@Query() query: DateRangeQueryDto) {
    return this.transfersService.findAll(query);
  }

  @Post()
  create(@Body() dto: CreateCashTransferDto) {
    return this.transfersService.create(dto);
  }

  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.transfersService.remove(id);
  }
}
