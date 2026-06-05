import { Controller, Get, Redirect } from '@nestjs/common';
import { ApiExcludeEndpoint } from '@nestjs/swagger';
import { Public } from './common/auth/public.decorator';

@Controller()
export class AppController {
  /** Send visitors of the bare root straight to the API docs. */
  @Get()
  @Public()
  @ApiExcludeEndpoint()
  @Redirect('/api/docs', 302)
  root() {
    return;
  }
}
