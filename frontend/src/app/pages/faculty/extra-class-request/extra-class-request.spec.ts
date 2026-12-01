import { ComponentFixture, TestBed } from '@angular/core/testing';

import { ExtraClassRequest } from './extra-class-request';

describe('ExtraClassRequest', () => {
  let component: ExtraClassRequest;
  let fixture: ComponentFixture<ExtraClassRequest>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [ExtraClassRequest]
    })
    .compileComponents();

    fixture = TestBed.createComponent(ExtraClassRequest);
    component = fixture.componentInstance;
    await fixture.whenStable();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });
});
