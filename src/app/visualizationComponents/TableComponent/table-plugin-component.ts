import {
  Injector,
  Component,
  Output,
  OnChanges,
  SimpleChange,
  EventEmitter,
  OnInit,
  ViewChild,
  ChangeDetectorRef,
  OnDestroy,
  ElementRef,
  Inject,
  ChangeDetectionStrategy
} from '@angular/core';
  import { AppComponentBase } from '@shared/common/app-component-base';
  import { EventManager } from '@angular/platform-browser';
  import { CommonService } from '../../contactTraceCommonServices/common.service';
  import { Table } from 'primeng/table';
  import { MicobeTraceNextPluginEvents } from '../../helperClasses/interfaces';
  import { MicrobeTraceNextVisuals } from '../../microbe-trace-next-plugin-visuals';
  import { SelectItem } from 'primeng/api';
  import { BaseComponentDirective } from '@app/base-component.directive';
  import { ComponentContainer } from 'golden-layout';
  import { saveAs } from 'file-saver';
  import { Subject, takeUntil } from 'rxjs';
import { CommonStoreService } from '@app/contactTraceCommonServices/common-store.services';
import { sanitizeExportCell } from '@app/contactTraceCommonServices/export-sanitization';
import { evidenceStateColumnField } from '@app/contactTraceCommonServices/uncertainty-missingness.model';
  
  /**
   * @title Complex Example
   */
  @Component({
    selector: 'TableComponent',
    templateUrl: './table-plugin-component.html',
    styleUrls: ['./table-plugin-component.less'],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
  export class TableComponent
    extends BaseComponentDirective
    implements OnInit, OnDestroy, MicobeTraceNextPluginEvents {
    @Output() DisplayGlobalSettingsDialogEvent = new EventEmitter();
    private destroy$ = new Subject<void>();
  
    viewActive = true;
    SelectedTableExportFilenameVariable = '';
  
    TableExportFileTypeList: any = [
      { label: 'xlsx', value: 'xlsx' },
      { label: 'csv', value: 'csv' }
    ];
    exportColumnOptions: any = [
      { label: 'All', value: true },
      { label: 'Current', value: false }
    ];
    exportAllColumns = false;
  
    dataSetView: SelectItem[];
    dataSetViewSelected: string;
  
    SelectedTableExportFileTypeListVariable = 'csv';
  
    SelectedTextSizeVariable: any = 14;
  
    ShowTableExportPane = false;
    ShowTableSettingsPane = false;
    IsDataAvailable = false;
    table: any;
    meta: any = ['selected', 'visible'];
    TableColumns: any[] = [];
    SelectableTableColumns: any[] = [];
    AvailableColumns: any[] = [];
    TableDatas: TableData[] = [];
    SelectedTableData: TableData;
    TableDataSelection: any[] = [];
    TableType: 'node' | 'link' | 'cluster' = 'node';
    filterTypes: FilterType[] = [
      { label: 'Contains', value: 'contains' },
      { label: '=', value: 'equals' },
      { label: '!=', value: 'notEquals' },
      { label: 'Starts With', value: 'startsWith' },
      { label: 'Ends With', value: 'endsWith' },
      { label: 'In', value: 'in' },
      { label: '<', value: 'lt' },
      { label: '<=', value: 'lte' },
      { label: '>', value: 'gt' },
      { label: '>=', value: 'gte' }
    ];
  
    selectedSize = '';
    sizes = [
      { name: 'Small', class: 'p-datatable-sm' },
      { name: 'Normal', class: '' },
      { name: 'Large', class: 'p-datatable-lg' }
    ];
  
    scrollHeight: string;
    tableStyle;
    selectedRows = 10;
    private allRowsPaginatorSelected = false;
  
    private visuals: MicrobeTraceNextVisuals;
  
    /**
     * Unique key written to every row once, capturing its first‑seen position.
     * This is never exposed in the column list.
     */
    private readonly _original_index_key = '_original_index';
  
    @ViewChild('dt') dataTable: Table;

    private isAllRowsPaginatorSelected(): boolean {
      return $('.p-paginator-rpp-dropdown .p-select-label').text().trim() === 'All';
    }

    private shouldTreatPaginatorAsAllRows(): boolean {
      return this.allRowsPaginatorSelected || this.isAllRowsPaginatorSelected();
    }

    private applySelectedRowsToTable(): void {
      if (this.dataTable) {
        this.dataTable.rows.set(this.selectedRows);
        this.dataTable.first.set(0);
      }

      this.cdref.detectChanges();
    }

    private markTableRendered(): void {
      if (!this.IsDataAvailable) return;

      // Table does not participate in the 2D render callback path, so direct
      // launches into Table must explicitly release the shared processing modal.
      setTimeout(() => {
        this.store.setNetworkRendered(true);
      });
    }
  
    constructor(
      injector: Injector,
      @Inject(BaseComponentDirective.GoldenLayoutContainerInjectionToken)
      private container: ComponentContainer,
      elRef: ElementRef,
      private cdref: ChangeDetectorRef,
      private eventManager: EventManager,
      private commonService: CommonService,
      private store: CommonStoreService
    ) {
      super(elRef.nativeElement);
  
      this.visuals = commonService.visuals;
      this.commonService.visuals.tableComp = this;
    }
  
    ngOnInit() {
      this.dataSetView = [];
      this.dataSetView.push({ label: 'Nodes', value: 'Node' });
      this.dataSetView.push({ label: 'Links', value: 'Link' });
      this.dataSetView.push({ label: 'Clusters', value: 'Cluster' });
  
      this.dataSetViewSelected = 'Node';
  
      this.IsDataAvailable =
        this.commonService.session.data.nodes.length == 0 ? false : true;
  
      if (this.IsDataAvailable) {
        if (!this.SelectedTableData || this.SelectedTableData.tableColumns.length == 0) {
          this.createTable(this.dataSetViewSelected);
        }
        this.markTableRendered();
      }
  
      let that = this;
  
      $(document).on('node-selected', function () {
        if (that.viewActive) {
          that.visuals.tableComp.setSelectedNodes();
        }
      });
  
      window.addEventListener('node-selected', () => {
        if (
          !this.visuals.microbeTrace.homepageTabs.find(
            (x) => x.isActive && x.label === 'Table'
          )
        ) {
          this.visuals.tableComp.setSelectedNodes();
        }
      });
  
      // offsets: 70 table-wrapper padding-top, 60 p-paginator, 10 table-wrapper padding-bottom
      this.scrollHeight =
        ($('tableComponent').height() - 70 - 60 - 10) + 'px';
      let width = $('tableComponent').width() - 23 + 'px';
      this.tableStyle = {
        'max-width': width,
        display: 'block'
      };
  
      this.container.on('resize', () => {
        this.goldenLayoutComponentResize();
      });
      this.container.on('hide', () => {
        this.viewActive = false;
        this.cdref.detectChanges();
      });
      this.container.on('show', () => {
        this.viewActive = true;
        this.createTable(this.dataSetViewSelected);
        this.setSelectedNodes();
        this.markTableRendered();
        this.cdref.detectChanges();
      });

      this.store.clusterUpdate$.pipe(takeUntil(this.destroy$)).subscribe(() => {
        this.createTable(this.dataSetViewSelected);
      });

      this.store.networkUpdated$.pipe(takeUntil(this.destroy$)).subscribe((networkUpdated) => {
        if (this.viewActive && networkUpdated) {
          this.createTable(this.dataSetViewSelected);
          this.markTableRendered();
          this.cdref.detectChanges();
          this.store.setNetworkUpdated(false);
        }
      });
    }
  
    /**
     * Exports table
     *
     * For exporting as excel file it calls this.saveAsExcelFile();
     *
     * For exporting as a csv it uses exportCSV() which is built into primeNG table object
     */
    exportVisualization() {
      if (this.SelectedTableExportFileTypeListVariable == 'xlsx') {
        this.saveAsExcelFile();
      } else {
        void this.saveAsCsvFile();
      }
  
      this.ShowTableExportPane = !this.ShowTableExportPane;
    }

    private buildExportRows(): any[] {
      const rowData = this.dataTable.filteredValue || this.dataTable.value || [];
      const columns = this.exportAllColumns
        ? this.SelectedTableData.availableColumns.map((column) => column.value)
        : this.SelectedTableData.tableColumns;
      const tableType = this.SelectedTableData?.tableType || this.TableType;

      return rowData.map((row) => {
        const output = {};
        columns.forEach((column) => {
          output[column.header] = sanitizeExportCell(this.formatFieldValueForDisplay(tableType, column.field, row[column.field]));
        });
        return output;
      });
    }

    private async saveAsCsvFile(fileName?: string): Promise<void> {
      const resolvedFileName = fileName ?? this.SelectedTableExportFilenameVariable;
      const rows = this.buildExportRows();
      const xlsx = await import('xlsx');
      const worksheet = xlsx.utils.json_to_sheet(rows);
      const csvText = xlsx.utils.sheet_to_csv(worksheet);
      const csvBlob = new Blob([csvText], { type: 'text/csv;charset=utf-8' });

      saveAs(csvBlob, `${resolvedFileName}.csv`);
    }
  
    /**
     * Allows users to export the table as an excel file
     * @param fileName optional if not given will use this.SelectedtableExportFilenameVariable
     */
    saveAsExcelFile(fileName?: string): void {
      if (fileName == undefined) {
        fileName = this.SelectedTableExportFilenameVariable;
      }
      import('xlsx').then((xlsx) => {
        const rowData = this.buildExportRows();
  
        let worksheet = xlsx.utils.json_to_sheet(rowData);
        const workbook = { Sheets: { data: worksheet }, SheetNames: ['data'] };
        const excelBuffer: any = xlsx.write(workbook, {
          bookType: 'xlsx',
          type: 'array'
        });
        const EXCEL_TYPE =
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet;charset=UTF-8';
        const EXCEL_EXTENSION = '.xlsx';
        const data: Blob = new Blob([excelBuffer], { type: EXCEL_TYPE });
        saveAs(data, fileName + EXCEL_EXTENSION);
      });
    }
  
    /**
     * Called first when filter is applied it applys filter to this.dataTable to update this.dataTable.filterValue
     * @param col
     */
    onTableFilter(col) {
      this.dataTable.filter(col.filterValue, col.field, col.filterType);
    }
  
    /**
     * Called second when a filter is applied, it updates values sotred in commonService.session.data and this.selectedRows if needed
     * @param event
     */
    onFilter(event) {
      let filteredValues = [];
      switch (this.visuals.tableComp.TableType) {
        case 'node':
          filteredValues =
            this.visuals.tableComp.commonService.session.data.nodes.filter((x) =>
              event.filteredValue.find((y) => y.index === x.index)
            );
          break;
        case 'link':
          filteredValues =
            this.visuals.tableComp.commonService.session.data.links.filter((x) =>
              event.filteredValue.find((y) => y.index === x.index)
            );
          break;
        case 'cluster':
          filteredValues =
            this.visuals.tableComp.commonService.session.data.clusters.filter(
              (x) => event.filteredValue.find((y) => y.id === x.id)
            );
          break;
      }
  
      this.visuals.tableComp.SelectedTableData.filter = event.filters;
  
      // Keep "All" behavior across filter changes, even though PrimeNG reduces
      // the numeric row count to the current filtered length.
      if (this.shouldTreatPaginatorAsAllRows()) {
        this.allRowsPaginatorSelected = true;
        this.selectedRows = event.filteredValue.length;
        this.applySelectedRowsToTable();
      }
    }

    onPage(event) {
      this.selectedRows = event.rows;

      setTimeout(() => {
        this.allRowsPaginatorSelected = this.isAllRowsPaginatorSelected();

        if (this.allRowsPaginatorSelected) {
          const filteredRows = this.dataTable?.filteredValue || this.SelectedTableData?.data || [];
          this.selectedRows = filteredRows.length;
        }

        this.applySelectedRowsToTable();
      });
    }
  
    // XXXXX changing font size in settings pane currently calls this function
    onDataChange(event) {}
  
    onFilterDataChange() {
      this.createTable(this.dataSetViewSelected);
      this.markTableRendered();
      this.cdref.detectChanges();
    }

    private restoreSavedFilters(tableData: TableData): void {
      if (!this.dataTable) return;

      const activeFilters = tableData.tableColumns.filter(
        (column) => column.filterValue !== undefined && column.filterValue !== null && column.filterValue !== ''
      );

      if (!activeFilters.length) return;

      setTimeout(() => {
        if (!this.dataTable || this.TableType !== tableData.tableType) return;

        this.dataTable.filters = {};
        this.dataTable.filteredValue = null;
        this.dataTable.value = tableData.data;
        activeFilters.forEach((column) => this.onTableFilter(column));

        if (tableData.tableType === 'node') {
          this.setSelectedNodes();
        }

        if (this.shouldTreatPaginatorAsAllRows()) {
          this.allRowsPaginatorSelected = true;
          const filteredRows = this.dataTable.filteredValue || this.dataTable.value || [];
          this.selectedRows = filteredRows.length;
          this.applySelectedRowsToTable();
        }
      });
    }
  
    /**
     * Function is called when a user selects a row by clicking on it.
     * It calls nodeSelect(event, true), which updates commonService.session.data.nodes/nodeFilteredValues
     * to be selected for the row/node and also emits a 'node-selected' event
     */
    onRowSelect(event) {
      this.nodeSelect(event, true);
    }
  
    /**
     * Function is called when a user unselects a row.
     * It calls nodeSelect(event, false), which updates commonService.session.data.nodes/nodeFilteredValues
     * to be selected for the row/node and also emits a 'node-selected' event
     */
    onRowUnselect(event) {
      this.nodeSelect(event, false);
    }
  
    /**
     * Called when a node is selected/unselected by clicking on a row. This function updates
     * commonService.session.data.nodes/nodeFilteredValues to be selected for the row/node and also emits a 'node-selected' event
     */
    nodeSelect(event: any, isSelect: boolean) {
      if (event.data === undefined) return;
  
      if (this.visuals.tableComp.TableType === 'node') {
        this.visuals.tableComp.commonService.session.data.nodes
          .filter((x) => x.index === event.data.index)
          .forEach((x) => (x.selected = isSelect));
        this.visuals.tableComp.commonService.session.data.nodeFilteredValues
          .filter((x) => x.index === event.data.index)
          .forEach((x) => (x.selected = isSelect));
      }
  
      $(document).trigger('node-selected');
    }
  
    /**
     * Update variables (such as TableType, selectedTableData) needed to update the contents of the table
     * @param type The type of data (node, link, cluster) to create table with
     */
    createTable(type: any = 'node') {
      // More than one Table tab can exist over the lifetime of a dashboard.
      // Keep the shared visualization pointer aligned with the component that
      // is actually rebuilding so UI events cannot update a hidden instance.
      this.commonService.visuals.tableComp = this;
      const requestedType = String(type || 'node').toLowerCase();
      type = ['node', 'link', 'cluster'].includes(requestedType)
        ? requestedType
        : 'node';

      // Keep the dropdown and rendered table on the same dataset. Existing
      // Table tabs are refreshed through onLoadNewData(), which can otherwise
      // rebuild Node rows while leaving the dropdown visibly set to Links.
      this.dataSetViewSelected =
        type.charAt(0).toUpperCase() + type.slice(1);
      this.TableType = type;
      const sourceData = type === 'node'
        ? this.visuals.tableComp.commonService.getVisibleNodes()
        : type === 'link'
          ? this.visuals.tableComp.commonService.getVisibleLinksForCurrentTimeline()
          : this.visuals.tableComp.commonService.session.data.clusters.filter((cluster) => cluster.visible);
  
      // checks if data for tableData exists in TableDatas, if not, creates a new TableData object and adds it to TableDatas
      let tableData: TableData | undefined = this.TableDatas.find(
        (x) => x.tableType === type
      );
      const isNewTableData: boolean = tableData == undefined;
      if (isNewTableData) {
        tableData = {
          tableType: type,
          data: [],
          dataSelection: [],
          tableColumns: this.visuals.tableComp.commonService.session.data[
            type + 'TableColumns'
          ],
          availableColumns: [],
          selectedTableColumns: [],
          filter: this.visuals.tableComp.commonService.session.data[type + 'Filter']
        };
  
        this.TableDatas.push(tableData);
      }
  
      this.visuals.tableComp.TableColumns = [];
  
      if (this.dataTable) {
        this.dataTable.reset();
        this.dataTable.filters = {};
        this.dataTable.filteredValue = null;
      }
  
      this.visuals.tableComp.commonService.session.data[type + 'Fields'].map(
        (d, i) => {
          if (this.visuals.tableComp.meta.includes(d)) return;
  
          let filterValue: string = '';
          let filterType = 'contains';
          if (tableData.filter) {
            const foundFilterItem = tableData.filter[d];
            if (foundFilterItem) {
              const filterMeta = Array.isArray(foundFilterItem)
                ? foundFilterItem.find((item) => item?.value !== undefined)
                : foundFilterItem;

              filterValue = filterMeta?.value ?? '';
              filterType = filterMeta?.matchMode ?? 'contains';
            }
          }
  
          const column = {
            field: d,
            header:
              d == 'nn'
                ? 'Nearest Neighbor'
                : this.visuals.tableComp.capitalize(d.replace('_', '')),
            filterValue: filterValue,
            filterType: filterType
          };
  
          const foundAvailableColumn = tableData.availableColumns.find(
            (x) => x.label === column.header
          );
  
          if (foundAvailableColumn) {
            foundAvailableColumn.filterValue = column.filterValue;
            foundAvailableColumn.value.filterType = column.filterType;
          } else {
            tableData.availableColumns.push({
              label: column.header,
              value: column,
              disabled: column.field === 'index'
            });
          }
        }
      );

      const evidenceMappings = type === 'node' || type === 'link'
        ? this.visuals.tableComp.commonService.session.data.uncertainty?.[type]?.mappings ?? []
        : [];
      evidenceMappings.forEach(mapping => {
        const field = evidenceStateColumnField(mapping.baseField);
        const column = {
          field,
          header: `${mapping.baseField} value state`,
          filterValue: '',
          filterType: 'contains',
          evidenceBaseField: mapping.baseField
        };

        if (!tableData.availableColumns.some(option => option.value.field === field)) {
          tableData.availableColumns.push({
            label: column.header,
            value: column,
            disabled: false
          });
        }
      });
  
      if (!tableData.tableColumns.length) {
        tableData.tableColumns = tableData.availableColumns
          .filter((curVal, index) => index <= 5)
          .map((x) => x.value);

        const firstEvidenceColumn = tableData.availableColumns.find(option => option.value.evidenceBaseField);
        if (firstEvidenceColumn) {
          tableData.tableColumns.push(firstEvidenceColumn.value);
        }
      }
  
      tableData.tableColumns.forEach((x) => {
        const c = tableData.availableColumns.find(
          (y) => y.value.header === x.header
        ).value;
        x.filterValue = c.filterValue;
        x.filterType = c.filterType;
      });
  
      tableData.data = [];
      sourceData.map((d, i) => {
        if (this.visuals.tableComp.meta.includes(d)) return;
  
        let nrow: any = {};
        tableData.availableColumns.map((e, n) => {
          const field = e.value.field;
          const evidenceBaseField = e.value.evidenceBaseField;
          let stringVal: String = evidenceBaseField
            ? this.commonService.getEvidenceValueStateLabel(type, d, evidenceBaseField)
            : d[field];
  
          if (stringVal === undefined || stringVal === null) {
            nrow[field] = '';
          } else {
            nrow[field] =
              stringVal.toString().indexOf(',') > -1
                ? stringVal.toString().split(',', 100).length > 1
                  ? stringVal.toString().split(',', 100).join('\n')
                  : stringVal
                : stringVal;
          }
        });
  
        /* -----------------------------------------------------------------
         * Preserve the row's first‑seen position so we can restore it later.
         * This key is **never** shown as a column.
         * -----------------------------------------------------------------*/
        nrow[this._original_index_key] = tableData.data.length;
        tableData.data.push(nrow);
      });
  
      const foundTableData = this.TableDatas.find((x) => x.tableType === type);
  
      if (foundTableData) {
        this.SelectedTableData = foundTableData;

        if (this.dataTable) {
          this.dataTable.value = foundTableData.data;
        }
      }

      this.cdref.detectChanges();

      this.restoreSavedFilters(tableData);

      if (this.allRowsPaginatorSelected) {
        this.selectedRows = tableData.data.length;
        this.applySelectedRowsToTable();
      }
  
      //set selected nodes
      this.visuals.tableComp.setSelectedNodes();
    }

    private shouldFormatFieldForDisplay(
      tableType: 'node' | 'link' | 'cluster',
      field: string
    ): boolean {
      const normalizedField = String(field || '').toLowerCase();
      return (tableType === 'link' && normalizedField === 'distance')
        || (tableType === 'cluster' && normalizedField === 'mean_genetic_distance');
    }

    private formatFieldValueForDisplay(
      tableType: 'node' | 'link' | 'cluster',
      field: string,
      value: any
    ): any {
      if (value === undefined || value === null || value === '') {
        return value;
      }

      if (!this.shouldFormatFieldForDisplay(tableType, field)) {
        return value;
      }

      const displayField = tableType === 'cluster' ? 'mean_genetic_distance' : 'distance';
      return this.commonService.formatDisplayedDistanceValue(Number(value), displayField);
    }

    formatCellValue(field: string, value: any): any {
      return this.formatFieldValueForDisplay(this.TableType, field, value);
    }
  
    /**
     * If this.TableType == 'node' update the node TableData.dataSelection to the nodes that are selected
     * in commonService.session.data.nodes AND reorder rows so that selected nodes rise to the top.
     *
     * The original visual order is always preserved via a hidden `_original_index` key added
     * once when the table is first built. As nodes are deselected, their rows drop back into
     * their exact original positions without disturbing user‑applied column sorting.
     */
    setSelectedNodes() {
      if (this.visuals.tableComp.TableType !== 'node') return;
  
      const foundTableData = this.TableDatas.find((x) => x.tableType === 'node');
      if (!foundTableData) return;
  
      /* current selection based on shared session state */
      const selected_nodes =
        this.visuals.tableComp.commonService.session.data.nodes.filter(
          (x) => x.selected
        );
  
      /* update highlighted selection in PrimeNG table */
      foundTableData.dataSelection = this.SelectedTableData.data.filter((row) =>
        selected_nodes.find((y) => y.index == row.index)
      );
  
      /* ---------------------------------------------------------------
       *  Reorder:  selected rows first (keep their mutual order),
       *            then un‑selected rows in their stored original order.
       * -------------------------------------------------------------- */
      const selected_rows = [];
      const unselected_rows = [];
  
      this.SelectedTableData.data.forEach((row) => {
        if (selected_nodes.find((y) => y.index == row.index)) {
          selected_rows.push(row);
        } else {
          unselected_rows.push(row);
        }
      });
  
      const order_by_original = (a, b) =>
        a[this._original_index_key] - b[this._original_index_key];
  
      selected_rows.sort(order_by_original);
      unselected_rows.sort(order_by_original);
  
      const new_data = [...selected_rows, ...unselected_rows];
  
      /* only mutate and trigger change detection if order actually changed */
      const order_changed =
        new_data.some(
          (row, idx) => row !== this.SelectedTableData.data[idx]
        );
  
      if (order_changed) {
        this.SelectedTableData.data = new_data;
  
        /* PrimeNG v14+: assign to dataTable.value to refresh viewport */
        if (this.dataTable) {
          this.dataTable.value = new_data;
        }
  
        this.cdref.detectChanges();
      }
  
      /* auto‑scroll to the first selected row for convenience */
      if (selected_rows.length && this.dataTable) {
        const first_index = 0; // by construction, first row is selected
        try {
          this.dataTable.scrollToVirtualIndex(first_index);
        } catch {
          this.dataTable.scrollTo({ top: first_index * 25 });
        }
      }
    }
  
    /**
     * @param s string
     * @returns s but with first letter capitatlized, if s is not string type returns empty string
     */
    capitalize(s): string {
      if (typeof s !== 'string') return '';
      return s.charAt(0).toUpperCase() + s.slice(1);
    }
  
    // XXXXX need to revisit for changing text size in table; currently unable to change size of text and changing the setting calls onDataChange()
    resetTextsize() {
      let s: any = $('#table-font-size').val();
      $('#table').css({
        'font-size': s + 'px',
        'line-height': s / 10
      });
    }
  
    reorderColumns() {
      let temp = this.SelectedTableData.tableColumns[2];
      this.SelectedTableData.tableColumns[2] =
        this.SelectedTableData.tableColumns[3];
      this.SelectedTableData.tableColumns[3] = temp;
    }
  
    /**
     * Opens settings pane for table component
     */
    openSettings() {
      this.visuals.tableComp.ShowTableSettingsPane =
        !this.visuals.tableComp.ShowTableSettingsPane;
    }
  
    /**
     * Opens export pane for table component
     */
    openExport() {
      this.visuals.tableComp.ShowTableExportPane =
        !this.visuals.tableComp.ShowTableExportPane;
    }
  
    openCenter() {}
  
    openRefreshScreen() {}
  
    /**
     * This function is called when the type of data to display in the table is changed (Nodes, Links, Cluster)
     * @param e event
     */
    openSelectDataSetScreen(e: any) {
      const selectedValue = typeof e === 'string' ? e : e?.value;

      this.dataSetViewSelected = selectedValue || this.dataSetViewSelected || 'Node';
      this.createTable(this.dataSetViewSelected);
      // after changing table type sometimes there is a visual bug that the following code fixes
      if (this.shouldTreatPaginatorAsAllRows()) {
        this.allRowsPaginatorSelected = true;
        this.selectedRows = this.SelectedTableData.data.length;
        this.applySelectedRowsToTable();
      }
    }
  
    onLoadNewData() {
      this.IsDataAvailable = this.commonService.session.data.nodes.length > 0;

      if (!this.dataSetViewSelected) {
        this.dataSetViewSelected = 'Node';
      }

      if (!this.IsDataAvailable) {
        this.cdref.detectChanges();
        return;
      }

      this.createTable(
        this.dataSetViewSelected
          || this.visuals.microbeTrace.dataSetViewSelected
          || 'Node'
      );
      if (this.allRowsPaginatorSelected) {
        this.selectedRows = this.SelectedTableData.data.length;
        this.applySelectedRowsToTable();
      }
      this.markTableRendered();
      this.cdref.detectChanges();
    }
  
    updateNodeColors() {
      //Not Relevant
    }
    updateVisualization() {
      //Not Relevant
    }
  
    applyStyleFileSettings() {
      //this.widgets = (window as any).context.commonService.session.style.widgets;
      //this.loadSettings();
    }
  
    updateLinkColor() {
      //Not Relevant
    }
  
    onRecallSession() {}
  
    goldenLayoutComponentResize() {
      this.scrollHeight =
        ($('tableComponent').height() - 70 - 60 - 10) + 'px';
      let width = $('tableComponent').width() - 23 + 'px';
      this.tableStyle = {
        width: width,
        display: 'block'
      };
      this.cdref.detectChanges();
    }
  
    /**
     * Called before the component is destroyed; it saves tableColumns for each node, link, and cluster in commonService.session.data
     */
    ngOnDestroy(): void {
      let foundTableData = this.TableDatas.find((x) => x.tableType === 'node');
      if (foundTableData) {
        this.visuals.tableComp.commonService.session.data.nodeTableColumns =
          foundTableData.tableColumns;
      }
  
      foundTableData = this.TableDatas.find((x) => x.tableType === 'link');
      if (foundTableData) {
        this.visuals.tableComp.commonService.session.data.linkTableColumns =
          foundTableData.tableColumns;
      }
  
      foundTableData = this.TableDatas.find((x) => x.tableType === 'cluster');
      if (foundTableData) {
        this.visuals.tableComp.commonService.session.data.clusterTableColumns =
          foundTableData.tableColumns;
      }

    this.destroy$.next();
    this.destroy$.complete();
    }
  }
  
  interface TableData {
    tableType: 'node' | 'link' | 'cluster';
    data: any[];
    dataSelection: any[];
    tableColumns: any[];
    availableColumns: any[];
    selectedTableColumns: any[];
    filter: any;
  }
  
  interface FilterType {
    label: string;
    value: string;
  }
  
  export namespace TableComponent {
    export const componentTypeName = 'Table';
  }
  
