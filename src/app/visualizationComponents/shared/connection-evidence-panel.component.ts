import {
  AfterViewInit,
  Component,
  ElementRef,
  EventEmitter,
  Input,
  OnChanges,
  Output,
  SimpleChanges,
  ViewChild,
} from '@angular/core';
import {
  ConnectionClassification,
  ConnectionConfidenceBand,
  ConnectionEvidenceDimensionResult,
  ConnectionEvidenceExplanation,
  ConnectionEvidenceState,
} from '@app/contactTraceCommonServices/connection-evidence.model';

@Component({
  selector: 'app-connection-evidence-panel',
  templateUrl: './connection-evidence-panel.component.html',
  styleUrls: ['./connection-evidence-panel.component.scss'],
  standalone: false,
})
export class ConnectionEvidencePanelComponent implements OnChanges, AfterViewInit {
  @Input() explanation: ConnectionEvidenceExplanation | null = null;
  @Output() closePanel = new EventEmitter<void>();
  @ViewChild('panelHeading') panelHeading?: ElementRef<HTMLElement>;

  private viewReady = false;

  ngAfterViewInit(): void {
    this.viewReady = true;
    this.focusHeading();
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (changes.explanation && this.explanation) this.focusHeading();
  }

  close(): void {
    this.closePanel.emit();
  }

  onKeydown(event: KeyboardEvent): void {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    this.close();
  }

  classificationLabel(value: ConnectionClassification): string {
    return value.charAt(0).toUpperCase() + value.slice(1);
  }

  confidenceLabel(value: ConnectionConfidenceBand): string {
    return value.charAt(0).toUpperCase() + value.slice(1);
  }

  stateLabel(value: ConnectionEvidenceState): string {
    const labels: Record<ConnectionEvidenceState, string> = {
      supporting: 'Supports',
      conflicting: 'Conflicts',
      missing: 'Missing',
      'not-applicable': 'Not applicable',
    };
    return labels[value];
  }

  dimensionIcon(dimension: ConnectionEvidenceDimensionResult): string {
    const icons: Record<ConnectionEvidenceState, string> = {
      supporting: 'pi-check-circle',
      conflicting: 'pi-times-circle',
      missing: 'pi-question-circle',
      'not-applicable': 'pi-minus-circle',
    };
    return icons[dimension.state];
  }

  private focusHeading(): void {
    if (!this.viewReady && !this.panelHeading) return;
    setTimeout(() => this.panelHeading?.nativeElement.focus(), 0);
  }
}
