import {
  ApplicationConfig,
  Injectable,
  inject,
  provideAppInitializer,
  provideBrowserGlobalErrorListeners,
} from '@angular/core';
import { DATE_PIPE_DEFAULT_OPTIONS } from '@angular/common';
import { Title } from '@angular/platform-browser';
import { RouterStateSnapshot, TitleStrategy, provideRouter } from '@angular/router';

import { routes } from './app.routes';
import { AuthService } from './core/services/auth.service';
import { MasterDataService } from './core/services/master-data.service';
import { withTimeout } from './core/utils/async.util';

@Injectable({ providedIn: 'root' })
export class AppTitleStrategy extends TitleStrategy {
  private readonly title = inject(Title);
  private readonly masterData = inject(MasterDataService);

  override updateTitle(routerState: RouterStateSnapshot): void {
    const appTitle = this.masterData.appTitle() || 'Conference Room Scheduler';
    const routeTitle = this.buildTitle(routerState);
    this.title.setTitle(routeTitle ? `${routeTitle} | ${appTitle}` : appTitle);
  }
}

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideRouter(routes),
    { provide: TitleStrategy, useClass: AppTitleStrategy },
    provideAppInitializer(() =>
      Promise.all([
        inject(AuthService).initialize(),
        withTimeout(inject(MasterDataService).load(), 4000, undefined),
      ])
    ),
    {
      provide: DATE_PIPE_DEFAULT_OPTIONS,
      useFactory: () => ({
        timezone: inject(MasterDataService).datePipeTimezone(),
      }),
    },
  ],
};
