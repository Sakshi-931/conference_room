import { Routes } from '@angular/router';

export const MEETINGS_ROUTES: Routes = [
  {
    path: '',
    title: 'Meetings',
    loadComponent: () =>
      import('./meeting-list/meeting-list.component').then(
        (m) => m.MeetingListComponent
      ),
  },
  {
    path: 'new',
    title: 'Schedule Meeting',
    loadComponent: () =>
      import('./meeting-form/meeting-form.component').then(
        (m) => m.MeetingFormComponent
      ),
  },
  {
    path: ':id',
    title: 'Meeting Details',
    loadComponent: () =>
      import('./meeting-details/meeting-details.component').then(
        (m) => m.MeetingDetailsComponent
      ),
  },
  {
    path: ':id/edit',
    title: 'Edit Meeting',
    loadComponent: () =>
      import('./meeting-form/meeting-form.component').then(
        (m) => m.MeetingFormComponent
      ),
  },
];
