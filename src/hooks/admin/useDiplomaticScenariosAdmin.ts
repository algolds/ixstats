"use client";

import { useState, useMemo } from "react";
import { api } from "~/trpc/react";
import { ALL_REALMS } from "~/lib/realms/realm-ids";
import { useNotify } from "~/hooks/useNotify";
import {
  type ScenarioFormData,
  type ChoiceDraft,
  type ChoiceFormData,
  defaultScenarioFormData,
  defaultChoiceFormData,
  scenarioToFormData,
  scenarioToCloneFormData,
  scenarioPayload,
  choiceToDraft,
  draftToChoice,
  filterDiplomaticScenarios,
} from "~/lib/admin/diplomatic-scenario-transforms";

export function useDiplomaticScenariosAdmin() {
  const notify = useNotify();

  const [typeFilter, setTypeFilter] = useState<string>("all");
  const [relationshipFilter, setRelationshipFilter] = useState<string[]>([]);
  const [difficultyFilter, setDifficultyFilter] = useState<string[]>([]);
  const [timeFrameFilter, setTimeFrameFilter] = useState<string[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [showInactive, setShowInactive] = useState(false);

  // Selection
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  const [isAddDialogOpen, setIsAddDialogOpen] = useState(false);
  const [editingScenario, setEditingScenario] = useState<any | null>(null);
  const [activeTab, setActiveTab] = useState("general");

  const [editingChoiceIndex, setEditingChoiceIndex] = useState<number | null>(null);
  const [choiceDraft, setChoiceDraft] = useState<ChoiceDraft>(
    choiceToDraft(defaultChoiceFormData())
  );

  const [formData, setFormData] = useState<ScenarioFormData>(defaultScenarioFormData());
  const [responseOptions, setResponseOptions] = useState<ChoiceFormData[]>([]);

  // Queries
  const {
    data: scenarios,
    isLoading,
    refetch,
  } = api.diplomaticScenarios.getAllScenariosAdmin.useQuery(
    {
      includeInactive: showInactive,
      includeExpired: showInactive,
      type: typeFilter !== "all" ? (typeFilter as any) : undefined,
      search: searchQuery || undefined,
    },
    {
      refetchOnWindowFocus: false,
    }
  );

  const { data: countries } = api.countries.getAll.useQuery(
    { limit: 500, realm: ALL_REALMS },
    {
      refetchOnWindowFocus: false,
      staleTime: 5 * 60 * 1000,
    }
  );

  const createMutation = api.diplomaticScenarios.createScenario.useMutation({
    onSuccess: () => {
      notify.success("Success", "Scenario created successfully");
      refetch();
      handleCloseDialog();
    },
    onError: (error) => {
      notify.error("Error", error.message || "Failed to create scenario");
    },
  });

  // Saves the form and the bulk status changes; each reports its own result
  const updateMutation = api.diplomaticScenarios.updateScenario.useMutation();

  const deleteMutation = api.diplomaticScenarios.deleteScenario.useMutation({
    onSuccess: () => {
      notify.success("Success", "Scenario deleted successfully");
      refetch();
    },
    onError: (error) => {
      notify.error("Error", error.message || "Failed to delete scenario");
    },
  });

  const filteredScenarios = useMemo(() => {
    return filterDiplomaticScenarios(
      scenarios,
      relationshipFilter,
      difficultyFilter,
      timeFrameFilter
    );
  }, [scenarios, relationshipFilter, difficultyFilter, timeFrameFilter]);

  const resetForm = () => {
    setFormData(defaultScenarioFormData());
    setResponseOptions([]);
    closeChoiceEditor();
    setActiveTab("general");
  };

  const handleCreate = () => {
    if (!formData.title || !formData.narrative || !formData.country1Id || !formData.country2Id) {
      notify.error("Validation Error", "Please fill in all required fields");
      return;
    }

    createMutation.mutate(scenarioPayload(formData, responseOptions));
  };

  const handleUpdate = () => {
    if (!editingScenario?.id) return;

    updateMutation.mutate(
      { id: editingScenario.id, ...scenarioPayload(formData, responseOptions) },
      {
        onSuccess: () => {
          notify.success("Success", "Scenario updated successfully");
          refetch();
          handleCloseDialog();
        },
        onError: (error) => notify.error("Error", error.message || "Failed to update scenario"),
      }
    );
  };

  const handleDelete = (id: string, title: string) => {
    if (confirm(`Are you sure you want to delete "${title}"?`)) {
      deleteMutation.mutate({ id });
    }
  };

  const handleEdit = (scenario: any) => {
    const { formData: initialForm, responseOptions: initialOpts } = scenarioToFormData(scenario);
    setFormData(initialForm);
    setResponseOptions(initialOpts);
    setEditingScenario(scenario);
    setActiveTab("general");
  };

  const handleClone = (scenario: any) => {
    const { formData: cloneForm, responseOptions: cloneOpts } = scenarioToCloneFormData(scenario);
    setFormData(cloneForm);
    setResponseOptions(cloneOpts);
    setIsAddDialogOpen(true);
    setActiveTab("general");
  };

  const setSelectedStatus = (
    status: "active" | "expired",
    verb: "activate" | "deactivate",
    done: "Activated" | "Deactivated"
  ) => {
    if (selectedIds.size === 0) {
      notify.warning("No selection", "Please select at least one scenario");
      return;
    }

    Promise.all(Array.from(selectedIds).map((id) => updateMutation.mutateAsync({ id, status })))
      .then(() => {
        notify.success("Success", `${done} ${selectedIds.size} scenarios`);
        setSelectedIds(new Set());
      })
      .catch(() => {
        notify.error("Error", `Failed to ${verb} some scenarios`);
      })
      .finally(() => refetch());
  };

  const handleSelectAll = () => {
    if (selectedIds.size === filteredScenarios.length) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(filteredScenarios.map((s) => s.id)));
    }
  };

  const handleToggleSelect = (id: string) => {
    const newSet = new Set(selectedIds);
    if (newSet.has(id)) {
      newSet.delete(id);
    } else {
      newSet.add(id);
    }
    setSelectedIds(newSet);
  };

  const handleCloseDialog = () => {
    setIsAddDialogOpen(false);
    setEditingScenario(null);
    resetForm();
  };

  // Choice management
  const closeChoiceEditor = () => {
    setEditingChoiceIndex(null);
    setChoiceDraft(choiceToDraft(defaultChoiceFormData()));
  };

  const handleAddChoice = () => {
    setEditingChoiceIndex(responseOptions.length);
    setChoiceDraft(choiceToDraft({ ...defaultChoiceFormData(), id: `choice_${Date.now()}` }));
  };

  const handleEditChoice = (index: number) => {
    const choice = responseOptions[index];
    if (choice) {
      setChoiceDraft(choiceToDraft(choice));
      setEditingChoiceIndex(index);
    }
  };

  const handleSaveChoice = () => {
    if (!choiceDraft.label || !choiceDraft.description) {
      notify.error("Validation Error", "Choice label and description are required");
      return;
    }
    if (editingChoiceIndex === null) return;
    const saved = draftToChoice(choiceDraft);
    if (!saved) {
      notify.error("Validation Error", "Effects and predicted outcomes must be JSON objects");
      return;
    }

    setResponseOptions(
      editingChoiceIndex < responseOptions.length
        ? responseOptions.map((choice, i) => (i === editingChoiceIndex ? saved : choice))
        : [...responseOptions, saved]
    );
    closeChoiceEditor();
  };

  const handleDeleteChoice = (index: number) => {
    setResponseOptions(responseOptions.filter((_, i) => i !== index));
    if (editingChoiceIndex === null) return;
    if (editingChoiceIndex === index) closeChoiceEditor();
    // The choice being edited moved up one place
    else if (index < editingChoiceIndex) setEditingChoiceIndex(editingChoiceIndex - 1);
  };

  return {
    // Data
    filteredScenarios,
    countries: countries?.countries || [],
    isLoading,
    isPending: createMutation.isPending || updateMutation.isPending,

    typeFilter,
    setTypeFilter,
    relationshipFilter,
    setRelationshipFilter,
    difficultyFilter,
    setDifficultyFilter,
    timeFrameFilter,
    setTimeFrameFilter,
    searchQuery,
    setSearchQuery,
    showInactive,
    setShowInactive,

    // Selection
    selectedIds,
    handleSelectAll,
    handleToggleSelect,
    handleBulkActivate: () => setSelectedStatus("active", "activate", "Activated"),
    handleBulkDeactivate: () => setSelectedStatus("expired", "deactivate", "Deactivated"),

    isAddDialogOpen,
    handleAdd: () => {
      resetForm();
      setIsAddDialogOpen(true);
    },
    editingScenario,
    activeTab,
    setActiveTab,
    handleCloseDialog,

    editingChoiceIndex,
    choiceDraft,
    setChoiceDraft,
    handleAddChoice,
    handleEditChoice,
    handleSaveChoice,
    handleDeleteChoice,
    closeChoiceEditor,

    // Form state & actions
    formData,
    setFormData,
    responseOptions,
    handleSave: editingScenario ? handleUpdate : handleCreate,
    handleDelete,
    handleEdit,
    handleClone,
  };
}

export type DiplomaticScenariosAdmin = ReturnType<typeof useDiplomaticScenariosAdmin>;
