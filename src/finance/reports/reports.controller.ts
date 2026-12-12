import { Controller, Get, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { DateRangeQueryDto } from '../../common/dto/date-range.dto';
import { ReportsService } from './reports.service';

@ApiTags('Finance Reports')
@Controller('finance/reports')
export class ReportsController {
  constructor(private readonly reportsService: ReportsService) {}

  @Get('summary')
  getSummary(@Query() query: DateRangeQueryDto) {
    return this.reportsService.getSummary(query);
  }

  @Get('dashboard')
  getDashboard() {
    return this.reportsService.getDashboard();
  }

  @Get('nequi-balances')
  getNequiBalances() {
    return this.reportsService.getNequiBalances();
  }
}
