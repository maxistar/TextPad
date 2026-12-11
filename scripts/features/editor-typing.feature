Feature: Editor text entry
  Scenario: Enter configured editor text
    Given the TextPad app is open and ready for editing
    When I enter the configured editor text
    Then the editor contains the configured text exactly
