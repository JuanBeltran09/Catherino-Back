import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  CreateExpenseDto,
  CreateRecurringTemplateDto,
  ExpenseFilterQueryDto,
  PayRecurringExpenseDto,
  RecurringQueryDto,
  UpdateRecurringTemplateDto,
} from './dto/expense.dto';
import { ExpensesService } from './expenses.service';

@ApiTags('Expenses')
@Controller('expenses')
export class ExpensesController {
  constructor(private readonly expensesService: ExpensesService) {}

  @Get()
  findAll(@Query() query: ExpenseFilterQueryDto) {
    return this.expensesService.findAll(query);
  }

  @Post()
  createDirect(@Body() dto: CreateExpenseDto) {
    return this.expensesService.createDirect(dto);
  }

  @Get('recurring')
  findRecurring(@Query() query: RecurringQueryDto) {
    return this.expensesService.findRecurringWithStatus(query);
  }

  @Post('recurring')
  createTemplate(@Body() dto: CreateRecurringTemplateDto) {
    return this.expensesService.createTemplate(dto);
  }

  @Patch('recurring/:id')
  updateTemplate(
    @Param('id') id: string,
    @Body() dto: UpdateRecurringTemplateDto,
  ) {
    return this.expensesService.updateTemplate(id, dto);
  }

  @Delete('recurring/:id')
  removeTemplate(@Param('id') id: string) {
    return this.expensesService.removeTemplate(id);
  }

  @Post('recurring/:id/pay')
  payRecurring(
    @Param('id') id: string,
    @Body() dto: PayRecurringExpenseDto,
  ) {
    return this.expensesService.payRecurring(id, dto);
  }

  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.expensesService.remove(id);
  }
}
