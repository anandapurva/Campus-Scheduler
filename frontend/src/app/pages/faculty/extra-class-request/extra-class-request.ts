
import { Component, OnInit, ChangeDetectorRef  } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { RouterLink, RouterLinkActive } from '@angular/router';
import { ProgramService } from '../../../services/program';
import { DepartmentService } from '../../../services/department';
import { SubjectService } from '../../../services/subject';
import { BatchService } from '../../../services/batch';
import { AcademicSessionService } from '../../../services/academic-session';
import { ExtraClassService } from '../../../services/extra-class';

@Component({
  selector: 'app-extra-class-request',
  standalone: true,
  imports: [
    CommonModule, 
    FormsModule,
    RouterLink,
    RouterLinkActive
  ],
  templateUrl: './extra-class-request.html',
  styleUrls: ['./extra-class-request.css']
})
export class ExtraClassRequest implements OnInit {

  programs: any[] = [];
  departments: any[] = [];
  semesters: any[] = [];
  subjects: any[] = [];
  batches: any[] = [];
  availableSlots: any[] = [];
  practicalStarts: any[] = [];
  availableRooms: any[] = [];
  myRequests: any[] = [];

  academicSessionId = 0;
  academicSessionStartYear = 0;

  selectedProgramId: number | null = null;
  selectedDepartmentId: number | null = null;
  selectedSemesterId: number | null = null;
  selectedSubjectId: number | null = null;

  selectedBatchIds: number[] = [];
  selectedSlotId: number | null = null;
  selectedRoomIds: number[] = [];

  requestDate = '';
  lectureType: 'L' | 'T' | 'P' = 'L';

  loading = false;
  checkingAvailability = false;
  submitting = false;

  message = '';
  errorMessage = '';
  minRequestDate = '';

  teacherName = 'Teacher';
  department = '';
  canEdit = false;

  constructor(
    private programService: ProgramService,
    private departmentService: DepartmentService,
    private subjectService: SubjectService,
    private batchService: BatchService,
    private academicSessionService: AcademicSessionService,
    private extraClassService: ExtraClassService,
    private router: Router,
    private cdr: ChangeDetectorRef
  ) {}

  ngOnInit(): void {
    this.setMinimumDate();
    this.loadTeacherData();
    this.loadPrograms();
    this.loadActiveSession();
    this.loadMyRequests();
  }

  private setMinimumDate(): void {
    const today = new Date();
    const year = today.getFullYear();
    const month = String(today.getMonth() + 1).padStart(2, '0');
    const day = String(today.getDate()).padStart(2, '0');

    this.minRequestDate = `${year}-${month}-${day}`;
    this.requestDate = this.minRequestDate;
  }

  private clearMessages(): void {
    this.message = '';
    this.errorMessage = '';
  }

  private getArray(response: any, ...keys: string[]): any[] {
    if (Array.isArray(response)) {
      return response;
    }

    for (const key of keys) {
      if (Array.isArray(response?.[key])) {
        return response[key];
      }
    }

    return [];
  }

  loadPrograms(): void {
    this.programService.getPrograms().subscribe({
      next: (response: any) => {
        this.programs = Array.isArray(response)
          ? response
          : response?.programs ||
            response?.data ||
            response?.rows ||
            [];

        this.cdr.detectChanges();
      },
      error: (error) => {
        console.error('Program API error:', error);
        this.errorMessage = 'Unable to load programs.';
        this.cdr.detectChanges();
      }
    });
  }

  loadActiveSession(): void {
    this.academicSessionService.getActiveSession().subscribe({
      next: (response: any) => {
        if (response?.active && response.session) {
          this.academicSessionId = Number(response.session.id);
          this.academicSessionStartYear =
            Number(response.session.start_year);
        } else {
          this.errorMessage = 'No active academic session found.';
        }

        this.cdr.detectChanges();
      },
      error: () => {
        this.errorMessage = 'Unable to load the active academic session.';
        this.cdr.detectChanges();
      }
    });
  }

  onProgramChange(): void {
    this.selectedDepartmentId = null;
    this.selectedSemesterId = null;
    this.selectedSubjectId = null;

    this.departments = [];
    this.semesters = [];
    this.subjects = [];
    this.batches = [];

    this.resetAvailability();
    this.cdr.detectChanges();

    if (!this.selectedProgramId) {
      return;
    }

    this.departmentService
      .getDepartmentsByProgram(this.selectedProgramId)
      .subscribe({
        next: (response: any) => {
          this.departments = this.getArray(
            response,
            'departments',
            'data'
          );

          this.cdr.detectChanges();
        },
        error: () => {
          this.errorMessage = 'Unable to load departments.';
          this.cdr.detectChanges();
        }
      });

    this.programService
      .getSemesters(this.selectedProgramId)
      .subscribe({
        next: (response: any) => {
          this.semesters = this.getArray(
            response,
            'semesters',
            'data'
          );

          this.cdr.detectChanges();
        },
        error: () => {
          this.errorMessage = 'Unable to load semesters.';
          this.cdr.detectChanges();
        }
      });
  }

  onDepartmentChange(): void {
    this.selectedSubjectId = null;
    this.subjects = [];
    this.batches = [];

    this.resetAvailability();
    this.loadSubjects();
  }

  loadTeacherData(): void {
  const user = localStorage.getItem('user');

  if (!user) {
    this.router.navigate(['/login']);
    return;
  }

  const userData = JSON.parse(user);

  this.teacherName = userData.full_name || 'Teacher';
  this.department = userData.department || '';

  this.canEdit =
    userData.can_edit === 1 ||
    userData.can_edit === true;
}

  onSemesterChange(): void {
    this.selectedSubjectId = null;
    this.subjects = [];
    this.batches = [];

    this.resetAvailability();
    this.loadSubjects();
  }

  private loadSubjects(): void {
    if (
      !this.selectedProgramId ||
      !this.selectedDepartmentId ||
      !this.selectedSemesterId
    ) {
      return;
    }

    const program = this.programs.find(
      p => Number(p.id) === Number(this.selectedProgramId)
    );

    const department = this.departments.find(
      d => Number(d.id) === Number(this.selectedDepartmentId)
    );

    const semester = this.semesters.find(
      s => Number(s.id) === Number(this.selectedSemesterId)
    );

    if (!program || !department || !semester) {
      return;
    }

    this.subjectService.getSubjects(
      String(program.program_name ?? program.name ?? program.id),
      String(department.id),
      Number(semester.id)
    ).subscribe({
      next: (response: any) => {
        this.subjects = this.getArray(
          response,
          'subjects',
          'data'
        );

        this.cdr.detectChanges();
      },
      error: () => {
        this.errorMessage = 'Unable to load subjects.';
        this.cdr.detectChanges();
      }
    });
  }

  get totalStudents(): number {
    return this.selectedBatchIds.length * 30;
  }

  onSubjectChange(): void {
    this.batches = [];
    this.selectedBatchIds = [];
    this.resetAvailability();
    this.cdr.detectChanges();

    if (!this.selectedSubjectId) {
      return;
    }

    if (!this.academicSessionStartYear) {
      this.errorMessage = 'Active academic session is not loaded yet.';
      this.cdr.detectChanges();
      return;
    }

    const program = this.programs.find(
      p => Number(p.id) === Number(this.selectedProgramId)
    );

    const department = this.departments.find(
      d => Number(d.id) === Number(this.selectedDepartmentId)
    );

    const semester = this.semesters.find(
      s => Number(s.id) === Number(this.selectedSemesterId)
    );

    if (!program || !department || !semester) {
      return;
    }

const programName = String(
  program.program_name ?? program.name ?? ''
).trim().toUpperCase();

let normalizedProgram = '';

if (programName.includes('BTECH') || programName.includes('B.TECH')) {
  normalizedProgram = 'BTECH';
} else if (programName.includes('MTECH') || programName.includes('M.TECH')) {
  normalizedProgram = 'MTECH';
} else {
  this.errorMessage = 'Unsupported program: ' + programName;
  this.cdr.detectChanges();
  return;
}

    this.batchService.getEligibleBatches(
      normalizedProgram,
      Number(semester.semester_number),
      String(department.abbreviation ?? department.name),
      this.academicSessionStartYear,
      Number(this.selectedSubjectId)
    ).subscribe({
      next: (response: any) => {
        this.batches = this.getArray(response, 'batches', 'data');
        this.cdr.detectChanges();
      },
      error: (error: any) => {
        console.error('Eligible batches API error:', error.error);
        this.errorMessage =
          error.error?.message || 'Unable to load eligible batches.';
        this.cdr.detectChanges();
      }
    });
  }

  onBatchChange(batchId: number, checked: boolean): void {
  if (checked) {
    if (!this.selectedBatchIds.includes(Number(batchId))) {
      this.selectedBatchIds.push(Number(batchId));
    }
  } else {
    this.selectedBatchIds = this.selectedBatchIds.filter(
      id => id !== Number(batchId)
    );
  }

  // Automatically updates totalStudents through getter
  this.resetAvailability();
  this.cdr.detectChanges();
}

  onLectureTypeChange(): void {
    this.resetAvailability();
  }

  onDateChange(): void {
    this.resetAvailability();
  }

  resetAvailability(): void {
    this.availableSlots = [];
    this.practicalStarts = [];
    this.availableRooms = [];

    this.selectedSlotId = null;
    this.selectedRoomIds = [];
  }

  private getAvailabilityPayload(slotIds?: number[]): any {
    return {
      academicSessionId: this.academicSessionId,
      subjectId: Number(this.selectedSubjectId),
      requestDate: this.requestDate,
      lectureType: this.lectureType,
      batchIds: this.selectedBatchIds,
      totalStudents: Number(this.totalStudents),
      ...(slotIds ? { slotIds } : {})
    };
  }

  checkAvailableSlots(): void {
    this.clearMessages();
    this.resetAvailability();

    if (!this.academicSessionId) {
      this.errorMessage = 'Active academic session is not available.';
      return;
    }

    if (!this.selectedSubjectId) {
      this.errorMessage = 'Please select a subject.';
      return;
    }

    if (!this.requestDate) {
      this.errorMessage = 'Please select a date.';
      return;
    }

    if (!this.selectedBatchIds.length) {
      this.errorMessage = 'Please select at least one batch.';
      return;
    }

    if (this.totalStudents <= 0) {
      this.errorMessage = 'Select at least one batch.';
      return;
    }

    this.checkingAvailability = true;

    this.extraClassService
      .checkAvailability(this.getAvailabilityPayload())
      .subscribe({
        next: (response: any) => {
          this.checkingAvailability = false;

          if (!response?.success) {
            this.errorMessage =
              response?.message || 'Unable to check availability.';
            this.cdr.detectChanges();
            return;
          }

          this.availableSlots = response.availableSlots || [];
          this.practicalStarts = response.practicalStarts || [];

          if (
            this.lectureType === 'P' &&
            !this.practicalStarts.length
          ) {
            this.message = 'No consecutive practical slots are available.';
          } else if (
            this.lectureType !== 'P' &&
            !this.availableSlots.length
          ) {
            this.message = 'No slots are available for the selected date.';
          }

          this.cdr.detectChanges();
        },
        error: (error: any) => {
          this.checkingAvailability = false;
          this.errorMessage =
            error?.error?.message || 'Availability check failed.';

          this.cdr.detectChanges();
        }
      });
  }

  onSlotChange(): void {
    this.availableRooms = [];
    this.selectedRoomIds = [];

    if (!this.selectedSlotId) {
      return;
    }

    const slotIds = this.lectureType === 'P'
      ? [Number(this.selectedSlotId), Number(this.selectedSlotId) + 1]
      : [Number(this.selectedSlotId)];

    this.checkingAvailability = true;
    this.clearMessages();

    this.extraClassService
      .checkAvailability(this.getAvailabilityPayload(slotIds))
      .subscribe({
        next: (response: any) => {
          this.checkingAvailability = false;

          if (!response?.success) {
            this.errorMessage =
              response?.message || 'Unable to load available rooms.';
            this.cdr.detectChanges();
            return;
          }

          this.availableRooms = response.availableRooms || [];

          if (!this.availableRooms.length) {
            this.message = 'No suitable rooms are available.';
          }

          this.cdr.detectChanges();
        },
        error: (error: any) => {
          this.checkingAvailability = false;
          this.errorMessage =
            error?.error?.message || 'Unable to load available rooms.';

          this.cdr.detectChanges();
        }
      });
  }

  onRoomChange(roomId: number, checked: boolean): void {
    if (this.lectureType === 'P') {
      if (checked) {
        if (!this.selectedRoomIds.includes(Number(roomId))) {
          this.selectedRoomIds.push(Number(roomId));
        }
      } else {
        this.selectedRoomIds = this.selectedRoomIds.filter(
          id => id !== Number(roomId)
        );
      }
    } else {
      this.selectedRoomIds = checked ? [Number(roomId)] : [];
    }
  }

  get selectedRoomCapacity(): number {
    return this.availableRooms
      .filter(room => this.selectedRoomIds.includes(Number(room.id)))
      .reduce((total, room) => total + Number(room.capacity || 0), 0);
  }

  get hasEnoughRoomCapacity(): boolean {
    if (this.lectureType !== 'P') {
      return this.selectedRoomIds.length === 1;
    }

    return this.selectedRoomIds.length > 0 &&
      this.selectedRoomCapacity >= Number(this.totalStudents);
  }

  get selectedSlotLabel(): string {
    if (!this.selectedSlotId) {
      return '';
    }

    const slot = this.lectureType === 'P'
      ? this.practicalStarts.find(
          s => Number(s.id ?? s.slot_id) === Number(this.selectedSlotId)
        )
      : this.availableSlots.find(
          s => Number(s.id ?? s.slot_id) === Number(this.selectedSlotId)
        );

    return slot?.label ||
      `${slot?.start || slot?.start_time || ''} - ${slot?.end || slot?.end_time || ''}`;
  }

  submitRequest(): void {
    this.clearMessages();

    if (!this.selectedSlotId) {
      this.errorMessage = 'Please select an available slot.';
      return;
    }

    if (!this.hasEnoughRoomCapacity) {
      this.errorMessage = this.lectureType === 'P'
        ? 'Select enough labs so their combined capacity covers all students.'
        : 'Please select one available room.';
      return;
    }

    const slotIds = this.lectureType === 'P'
      ? [Number(this.selectedSlotId), Number(this.selectedSlotId) + 1]
      : [Number(this.selectedSlotId)];

    const payload = {
      academicSessionId: this.academicSessionId,
      programId: Number(this.selectedProgramId),
      departmentId: Number(this.selectedDepartmentId),
      semesterId: Number(this.selectedSemesterId),
      subjectId: Number(this.selectedSubjectId),
      requestDate: this.requestDate,
      lectureType: this.lectureType,
      totalStudents: Number(this.totalStudents),
      batchIds: this.selectedBatchIds,
      slotIds,
      roomIds: this.selectedRoomIds
    };

    this.submitting = true;

    this.extraClassService.createRequest(payload).subscribe({
      next: (response: any) => {
        this.submitting = false;

        if (!response?.success) {
          this.errorMessage =
            response?.message || 'Request could not be submitted.';
          this.cdr.detectChanges();
          return;
        }

        this.message = 'Extra class request submitted successfully.';
        this.resetAvailability();
        this.selectedBatchIds = [];

        this.loadMyRequests();
        this.cdr.detectChanges();
      },
      error: (error: any) => {
        this.submitting = false;
        this.errorMessage =
          error?.error?.message || 'Unable to submit the request.';

        this.cdr.detectChanges();
      }
    });
  }

  loadMyRequests(): void {
    this.extraClassService.getMyRequests().subscribe({
      next: (response: any) => {
        this.myRequests = this.getArray(
          response,
          'requests',
          'data'
        );

        this.cdr.detectChanges();
      },
      error: () => {
        this.cdr.detectChanges();
      }
    });
  }

  trackById(index: number, item: any): number {
    return Number(item.id);
  }


  getTeacherInitials(): string {
  if (!this.teacherName) {
    return 'T';
  }

  const name = this.teacherName.trim();

  const parts = name.split(/\s+/);

  if (parts[0].toLowerCase() === 'dr.' ||
      parts[0].toLowerCase() === 'dr') {
    return parts.length >= 3
      ? parts[1][0].toUpperCase() + parts[2][0].toUpperCase()
      : parts[1]?.substring(0, 2).toUpperCase() || 'T';
  }

  return parts.length >= 2
    ? parts[0][0].toUpperCase() + parts[1][0].toUpperCase()
    : parts[0].substring(0, 2).toUpperCase();
}
}
