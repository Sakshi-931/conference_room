import {
  ApplicationConfig,
  inject,
  provideAppInitializer,
  provideBrowserGlobalErrorListeners,
} from '@angular/core';
import { DATE_PIPE_DEFAULT_OPTIONS } from '@angular/common';
import { provideRouter } from '@angular/router';

import { routes } from './app.routes';
import { AuthService } from './core/services/auth.service';
import { MasterDataService } from './core/services/master-data.service';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideRouter(routes),
    provideAppInitializer(() =>
      Promise.all([
        inject(AuthService).initialize(),
        inject(MasterDataService).load(),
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
