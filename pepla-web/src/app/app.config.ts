import { ApplicationConfig, provideBrowserGlobalErrorListeners } from '@angular/core';
import { provideHttpClient } from '@angular/common/http';
import { TitleStrategy, provideRouter, withComponentInputBinding } from '@angular/router';
import { CompanyTitle } from './core/company-title';
import { siteRoutes } from './site.routes';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideRouter(siteRoutes, withComponentInputBinding()),
    provideHttpClient(),
    { provide: TitleStrategy, useExisting: CompanyTitle },
  ],
};
