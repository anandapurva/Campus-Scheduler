
import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';

@Injectable({
  providedIn: 'root'
})
export class ExtraClassService {

  private apiUrl = 'http://localhost:5000/api/extra-class';

  constructor(private http: HttpClient) {}

  // Teacher: submit request
  createRequest(data: any): Observable<any> {
    return this.http.post(
      `${this.apiUrl}/requests`,
      data
    );
  }

  // Teacher: own request history
  getMyRequests(): Observable<any> {
    return this.http.get(
      `${this.apiUrl}/my-requests`
    );
  }

  // Admin: all requests
  getAllRequests(): Observable<any> {
    return this.http.get(
      `${this.apiUrl}/admin/requests`
    );
  }

  // Admin: approve/reject
  updateRequestStatus(
    requestId: number,
    status: 'APPROVED' | 'REJECTED',
    remarks: string
  ): Observable<any> {
    return this.http.put(
      `${this.apiUrl}/admin/requests/${requestId}/status`,
      {
        status,
        remarks
      }
    );
  }


  checkAvailability(data: {
  academicSessionId: number;
  subjectId: number;
  requestDate: string;
  lectureType: 'L' | 'T' | 'P';
  batchIds: number[];
  totalStudents: number;
  slotIds?: number[];
}): Observable<any> {
  return this.http.post(
    `${this.apiUrl}/availability`,
    data
  );
}
}
