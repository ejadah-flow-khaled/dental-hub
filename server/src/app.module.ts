import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { AuthGuard } from './core/auth';
import { AuthController } from './modules/auth.controller';
import { SettingsController } from './modules/settings.controller';
import { PatientsController } from './modules/patients.controller';
import { AppointmentsController } from './modules/appointments.controller';
import { DashboardController } from './modules/dashboard.controller';
import { LogsController } from './modules/logs.controller';
import { ClinicalController } from './modules/clinical.controller';
import { FinanceController } from './modules/finance.controller';
import { ResourceController } from './modules/resource.controller';
import { RecordsController } from './modules/records.controller';
import { Money2Controller } from './modules/money2.controller';
import { CrmController } from './modules/crm.controller';
import { OpsController } from './modules/ops.controller';
import { AiController } from './modules/ai.controller';
import { FaceController } from './modules/face.controller';
import { SpeechController } from './modules/speech.controller';
import { HubController } from './modules/hub.controller';
import { LabLinkController } from './modules/lablink.controller';
import { LabBillingController } from './modules/labbilling.controller';
import { LabCancelController } from './modules/labcancel.controller';
import { PortalController } from './modules/portal.controller';
import { MessagingController } from './modules/messaging.controller';
import { AutoMsgController } from './modules/automsg.controller';
import { SegController } from './modules/seg.controller';

@Module({
  controllers: [AuthController, SettingsController, PatientsController, AppointmentsController, DashboardController, LogsController, ClinicalController, FinanceController, RecordsController, Money2Controller, CrmController, OpsController, AiController, FaceController, SegController, HubController, LabLinkController, LabBillingController, LabCancelController, PortalController, MessagingController, AutoMsgController, SpeechController, ResourceController],
  providers: [{ provide: APP_GUARD, useClass: AuthGuard }],
})
export class AppModule {}
