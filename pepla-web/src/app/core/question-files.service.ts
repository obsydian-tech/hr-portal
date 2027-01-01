import { HttpClient, HttpHeaders } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../environments/environment';
import type { components } from './api/openapi';
import { AuthService } from './auth/auth.service';

type S = components['schemas'];
export type ShownFile = S['HelpDeskFile'];
export type FileUse = { for: 'question' } | { for: 'reply'; question_id: string };

/** NH-468 (HD-11): the calls for files on questions. Nothing is kept. */
@Injectable({ providedIn: 'root' })
export class QuestionFilesService {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);
  private readonly base = `${environment.employeesApiUrl}/v1/help-desk`;
  private async options() {
    const token = await this.auth.idToken();
    if (!token) throw new Error('not signed in');
    return { headers: new HttpHeaders({ Authorization: `Bearer ${token}` }) };
  }
  async start(use: FileUse, file: { name: string; type: string; size: number; request_id: string }) { return firstValueFrom(this.http.post<S['HelpDeskUploadLink']>(`${this.base}${use.for === 'reply' ? '/hr' : ''}/uploads`, { ...use, ...file }, await this.options())); }
  async check(id: string) { return firstValueFrom(this.http.post<S['HelpDeskUploadChecked']>(`${this.base}/uploads/${encodeURIComponent(id)}/check`, {}, await this.options())); }
  async link(hr: boolean, question: string, file: string) { return firstValueFrom(this.http.get<S['HelpDeskFileLink']>(`${this.base}${hr ? '/hr' : ''}/questions/${encodeURIComponent(question)}/files/${encodeURIComponent(file)}`, await this.options())); }
}
