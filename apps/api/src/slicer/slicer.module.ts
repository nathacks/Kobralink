import { Module } from '@nestjs/common';
import { SlicerController } from './slicer.controller';
import { SlicerService } from './slicer.service';

@Module({ controllers: [SlicerController], providers: [SlicerService] })
export class SlicerModule {}
