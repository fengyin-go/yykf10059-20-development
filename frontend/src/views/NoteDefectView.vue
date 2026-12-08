<template>
  <section class="note-defect-page" data-testid="note-defect-page">
    <header class="page-head">
      <div>
        <h2>笔记转缺陷 · 一次办理</h2>
        <p class="page-desc">
          从随手笔记中挑出还需转为缺陷的待登记记录：缺陷词筛选、区域搜索、领取、转办、取回缺陷原号，受理结果回写笔记待办。
        </p>
      </div>
    </header>
    <NoteDefectPanel />
  </section>
</template>

<script setup lang="ts">
import NoteDefectPanel from './NoteDefectPanel.vue'
</script>
