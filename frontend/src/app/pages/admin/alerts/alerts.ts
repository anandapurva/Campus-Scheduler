import { Component, OnInit, ChangeDetectorRef } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ExtraClassService } from '../../../services/extra-class';

@Component({
  selector: 'app-alerts',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './alerts.html',
  styleUrls: ['./alerts.css']
})
export class Alerts implements OnInit {

  requests: any[] = [];

  loading = false;
  processingRequestId: number | null = null;

  errorMessage = '';
  successMessage = '';

  remarks: { [key: number]: string } = {};

  constructor(
    private extraClassService: ExtraClassService,
    private cdr: ChangeDetectorRef
  ) {}

  ngOnInit(): void {
    this.loadRequests();
  }

  loadRequests(): void {
    this.loading = true;
    this.errorMessage = '';

    this.extraClassService.getAllRequests().subscribe({
      next: (response: any) => {
        // Supports either an array or common API response wrappers.
        if (Array.isArray(response)) {
          this.requests = response;
        } else {
          this.requests =
            response?.requests ??
            response?.data ??
            response?.rows ??
            [];
        }

        this.loading = false;
        this.cdr.detectChanges();
      },
      error: (error) => {
        console.error('Error loading extra-class requests:', error);
        this.errorMessage =
          error?.error?.message || 'Unable to load alerts.';
        this.loading = false;
        this.cdr.detectChanges();
      }
    });
  }

  get pendingCount(): number {
    return this.requests.filter(
      request => request.status === 'PENDING'
    ).length;
  }

  get approvedCount(): number {
    return this.requests.filter(
      request => request.status === 'APPROVED'
    ).length;
  }

  get rejectedCount(): number {
    return this.requests.filter(
      request => request.status === 'REJECTED'
    ).length;
  }

  updateStatus(
    requestId: number,
    status: 'APPROVED' | 'REJECTED'
  ): void {
    const remarks = this.remarks[requestId]?.trim() || '';

    if (status === 'REJECTED' && !remarks) {
      this.errorMessage = 'Please enter a reason before rejecting the request.';
      this.successMessage = '';
      return;
    }

    const action = status === 'APPROVED' ? 'approve' : 'reject';

    if (!confirm(`Are you sure you want to ${action} this request?`)) {
      return;
    }

    this.processingRequestId = requestId;
    this.errorMessage = '';
    this.successMessage = '';

    this.extraClassService
      .updateRequestStatus(requestId, status, remarks)
      .subscribe({
        next: (response: any) => {
          this.successMessage =
            response?.message ||
            `Extra-class request ${status.toLowerCase()} successfully.`;

          this.processingRequestId = null;
          this.loadRequests();
          this.cdr.detectChanges();
        },
        error: (error) => {
          console.error('Error updating request status:', error);

          this.errorMessage =
            error?.error?.message ||
            `Unable to ${action} this request.`;

          this.processingRequestId = null;
          this.cdr.detectChanges();
        }
      });
  }

  getSlotLabel(slot: any): string {
    if (typeof slot === 'string') {
      return slot;
    }

    if (slot?.start_time && slot?.end_time) {
      return `${slot.start_time} - ${slot.end_time}`;
    }

    return slot?.label ||
      (slot?.slot_id ? `Slot ${slot.slot_id}` : 'Slot');
  }

  getRoomLabel(room: any): string {
    if (typeof room === 'string') {
      return room;
    }

    return room?.room_name ||
      room?.room_id ||
      room?.name ||
      'Room';
  }

  getBatchLabel(batch: any): string {
    if (typeof batch === 'string') {
      return batch;
    }

    return batch?.batch_code ||
      batch?.name ||
      'Batch';
  }

  trackByRequestId(index: number, request: any): number {
    return request.id;
  }
}