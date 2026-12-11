import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  AddLayawayPaymentDto,
  CancelLayawayDto,
  CompleteLayawayDto,
  CreateLayawayDto,
  LayawayFilterQueryDto,
} from './dto/layaway.dto';
import { LayawaysService } from './layaways.service';

@ApiTags('Layaways')
@Controller('layaways')
export class LayawaysController {
  constructor(private readonly layawaysService: LayawaysService) {}

  @Get()
  findAll(@Query() query: LayawayFilterQueryDto) {
    return this.layawaysService.findAll(query);
  }

  @Get('summary')
  getSummary() {
    return this.layawaysService.getSummary();
  }

  @Post()
  create(@Body() dto: CreateLayawayDto) {
    return this.layawaysService.create(dto);
  }

  @Post(':id/payments')
  addPayment(@Param('id') id: string, @Body() dto: AddLayawayPaymentDto) {
    return this.layawaysService.addPayment(id, dto);
  }

  @Post(':id/complete')
  complete(@Param('id') id: string, @Body() dto: CompleteLayawayDto) {
    return this.layawaysService.complete(id, dto);
  }

  @Post(':id/cancel')
  cancel(@Param('id') id: string, @Body() dto: CancelLayawayDto) {
    return this.layawaysService.cancel(id, dto);
  }
}
